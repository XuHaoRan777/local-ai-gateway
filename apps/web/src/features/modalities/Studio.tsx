import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import {
  ArrowUp,
  AudioLines,
  Copy,
  Download,
  Feather,
  Plus,
  SlidersHorizontal,
  Volume2,
} from 'lucide-react';
import { api } from '../../api/studio';
import { Live } from './Live';
import { labels, type Entry } from '@gateway/contracts/catalog';

type Message = { role: 'user' | 'assistant'; content: string };
type Mode = 'text' | 'speech' | 'realtime';
type Props = {
  catalog: Entry[];
  mode: Mode;
  active: boolean;
  preferred?: { alias: string };
  setup: () => void;
  notify: (s: string) => void;
};
export function Studio({ catalog, mode, active, preferred, setup, notify }: Props) {
  const entries = catalog.filter((m) => m.kind === mode);
  const [model, setModel] = useState(''),
    [voice, setVoice] = useState(''),
    [speed, setSpeed] = useState(1),
    [busy, lock] = useState(false);
  const [input, setInput] = useState(''),
    [messages, setMessages] = useState<Message[]>([]),
    [system, setSystem] = useState(''),
    [usage, setUsage] = useState(''),
    [error, setError] = useState(''),
    [advanced, toggle] = useState(false);
  const [clip, setClip] = useState<{ url: string; ext: string; name: string; voice: string }>();
  const entry =
    entries.find((x) => x.alias === model) ||
    (!model ? entries.find((x) => x.primary) || entries[0] : undefined);
  const chosen = entry?.voices.includes(voice) ? voice : entry?.voices[0] || '';
  const voiceName = entry?.voiceLabels?.[entry.voices.indexOf(chosen)] ?? chosen;
  const defaultSpeaker = entry?.voiceLabels && entry.voices[0];
  // 更新千问默认音色后，工作台之前的临时选择不再覆盖新默认值。
  useEffect(() => {
    if (defaultSpeaker) setVoice('');
  }, [defaultSpeaker]);
  const list = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  useLayoutEffect(() => {
    if (!preferred) return;
    if (mode === 'text') {
      change(preferred.alias);
      return;
    }
    if (preferred.alias !== model) setError('');
    setModel(preferred.alias);
    setVoice('');
  }, [preferred]);
  useEffect(
    () => () => {
      if (clip) URL.revokeObjectURL(clip.url);
    },
    [clip],
  );
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages, busy, active]);
  function change(next: string) {
    if (entry?.alias === next) {
      setModel(next);
      return;
    }
    // 从设置试用同样要遵守工作台的切换保护，避免迟到的回复串入另一个会话。
    if (pending.current) {
      setError('试用时仍在等待回复，本次未切换模型。可在回复完成后重试。');
      return;
    }
    if (messages.length && !confirm('切换模型将清空会话，确认继续？')) return;
    setMessages([]);
    setModel(next);
    setVoice('');
    setSpeed(1);
    setError('');
    setUsage('');
  }
  async function submit() {
    if (!entry || !input.trim() || pending.current) return;
    pending.current = true;
    lock(true);
    setError('');
    const submitted = input;
    try {
      if (mode === 'text') {
        const turns: Message[] = [...messages, { role: 'user', content: submitted }];
        const request = [...(system.trim() ? [{ role: 'system', content: system }] : []), ...turns];
        if (request.length > 64 || request.reduce((n, x) => n + x.content.length, 0) > 96000)
          throw new Error('上下文过长，请新建会话后重试');
        // 以默认模型开始对话后，目录刷新不能让已有上下文转给新的默认模型。
        setModel(entry.alias);
        const r = await api('chat/completions', { model: entry.alias, messages: request });
        setMessages([...turns, r.choices[0].message]);
        setInput((v) => (v === submitted ? '' : v));
        setUsage(
          [
            r.usage.total_tokens != null ? r.usage.total_tokens + ' tokens' : '',
            r.choices[0].finish_reason === 'length' ? '输出已达到长度限制' : '',
          ]
            .filter(Boolean)
            .join(' · '),
        );
      } else {
        const res = await fetch('/studio/audio/speech', {
          method: 'POST',
          headers: { 'X-Studio': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: entry.alias,
            voice: chosen,
            input: submitted,
            speed: entry.speed ? speed : undefined,
          }),
        });
        if (!res.ok) throw new Error((await res.json()).message);
        const blob = await res.blob();
        setClip({
          url: URL.createObjectURL(blob),
          ext: blob.type === 'audio/wav' ? 'wav' : 'mp3',
          name: entry.name,
          voice: voiceName,
        });
      }
    } catch (e: any) {
      setError(e.message || '请求失败，请先核对厂商调用记录');
    } finally {
      lock(false);
      pending.current = false;
    }
  }
  function copy(text: string) {
    void navigator.clipboard.writeText(text).then(
      () => notify('已复制'),
      () => notify('请手动复制回复'),
    );
  }
  const Icon = mode === 'speech' ? Volume2 : mode === 'text' ? Feather : AudioLines;
  const text = mode === 'text';
  return (
    <main className="modality" hidden={!active}>
      <div className="studioBody">
        <div className="studioTitle">
          <h1>{labels[mode]}</h1>
          <i />
          {entries.length > 0 ? (
            <select
              aria-label={labels[mode] + '模型'}
              disabled={busy}
              value={entry?.alias || ''}
              onChange={(e) => change(e.target.value)}
            >
              {!entry && <option value="">选择可用模型</option>}
              {entries.map((x) => (
                <option key={x.alias} value={x.alias}>
                  {x.name}
                </option>
              ))}
            </select>
          ) : (
            <button className="ink" onClick={setup}>
              <Plus />
              配置模型
            </button>
          )}
          {!text && entry && (
            <select
              aria-label="选择音色"
              value={chosen}
              disabled={busy}
              onChange={(e) => setVoice(e.target.value)}
            >
              {entry.voices.map((id, i) => (
                <option key={id} value={id}>
                  {entry.voiceLabels?.[i] ?? id}
                </option>
              ))}
            </select>
          )}
          {text && (
            <>
              <button
                title="系统指令"
                onClick={() => toggle(!advanced)}
                className={advanced ? 'active' : ''}
              >
                <SlidersHorizontal />
                <span>指令</span>
              </button>
              <button
                title="新建会话"
                disabled={busy}
                onClick={() => {
                  if (!messages.length || confirm('清空本次对话？')) {
                    setMessages([]);
                    setError('');
                    setUsage('');
                  }
                }}
              >
                <Plus />
                <span>新会话</span>
              </button>
            </>
          )}
        </div>
        {!entry && (
          <div className="notice">
            尚无可用的{labels[mode]}模型，<button onClick={setup}>去设置</button>
          </div>
        )}
        {mode === 'realtime' ? (
          active && <Live entry={entry} voice={chosen} lock={lock} />
        ) : (
          <>
            {text && advanced && (
              <label className="system">
                系统指令
                <textarea
                  value={system}
                  maxLength={8000}
                  placeholder="可选，例如仅整理笔记中的事实，保留原文日期。"
                  onChange={(e) => setSystem(e.target.value)}
                />
              </label>
            )}
            {text ? (
              <div className="turns" ref={list}>
                {!messages.length && !busy && (
                  <div className="intent">
                    <Icon />
                    <h2>从一个问题开始</h2>
                    <p>本次上下文随每轮请求发送，刷新后清空</p>
                  </div>
                )}
                {messages.map((msg, i) => (
                  <div key={i} className={msg.role === 'user' ? 'turn user' : 'turn'}>
                    <div className="byline">
                      {msg.role === 'user' ? '你' : entry?.name || '模型'}
                    </div>
                    <div className="answer">{msg.content}</div>
                    {msg.role === 'assistant' && (
                      <div className="turnTools">
                        <button onClick={() => copy(msg.content)}>
                          <Copy />
                          复制
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {busy && <p role="status">正在等待模型回复…</p>}
              </div>
            ) : (
              <div className="script">
                <label>
                  朗读文本<span>{input.length} / 4000</span>
                </label>
                <textarea
                  aria-label="朗读文本"
                  placeholder="输入或粘贴需要朗读的内容…"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  maxLength={4000}
                />
                {entry?.speed && (
                  <label>
                    语速
                    <input
                      aria-label="语速"
                      type="range"
                      min=".5"
                      max="2"
                      step=".1"
                      value={speed}
                      onChange={(e) => setSpeed(Number(e.target.value))}
                    />
                    {speed.toFixed(1)}×
                  </label>
                )}
              </div>
            )}
            {error && <strong role="alert">{error}</strong>}
            <div className={text ? 'composer' : 'synth'}>
              {text && (
                <textarea
                  aria-label="文本消息"
                  maxLength={48000}
                  placeholder="输入消息，Ctrl + Enter 发送"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      (e.ctrlKey || e.metaKey) &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      void submit();
                    }
                  }}
                />
              )}
              <div className="row">
                <p>{text ? usage || '会话仅在此页面保留' : '音频由 AI 合成，刷新前请下载'}</p>
                <i />
                <button
                  className="primary"
                  onClick={submit}
                  disabled={!input.trim() || busy || !entry || (!text && input.length > 4000)}
                >
                  {busy ? '请求中…' : text ? '发送' : '合成语音'}
                  {text ? <ArrowUp /> : <AudioLines />}
                </button>
              </div>
            </div>
            {!text && clip && (
              <div className="clip">
                <div className="row">
                  <b>
                    {clip.name} · {clip.voice}
                  </b>
                  <i />
                  <a download={'speech-' + clip.voice + '.' + clip.ext} href={clip.url}>
                    <Download />
                    下载音频
                  </a>
                </div>
                <audio key={clip.url} controls src={clip.url} />
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
