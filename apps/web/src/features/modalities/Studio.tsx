import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { ArrowUp, Copy, Feather, Plus, SlidersHorizontal, AudioLines } from 'lucide-react';
import { api } from '../../api/studio';
import { useVoicePicker, VoiceFilters, VoiceSelect } from './VoicePicker';
import type { StudioVoice } from '@gateway/contracts/voices';
import { Asr } from './Asr';
import { Live } from './Live';
import { Synthesizer } from './Synthesizer';
import { VoiceDesigns } from './VoiceDesigns';
import { Transcription } from './Transcription';
import { labels, type Entry } from '@gateway/contracts/catalog';

type Message = { role: 'user' | 'assistant'; content: string };
type Mode = 'text' | 'speech' | 'realtime' | 'transcription';
type Props = {
  catalog: Entry[];
  voices: StudioVoice[];
  refresh: () => void;
  mode: Mode;
  active: boolean;
  preferred?: { alias: string; asr?: boolean };
  setup: () => void;
  notify: (s: string) => void;
};
export function Studio({
  catalog,
  voices,
  refresh,
  mode,
  active,
  preferred,
  setup,
  notify,
}: Props) {
  const [asr, setAsr] = useState(false);
  const [designing, setDesigning] = useState(false);
  const entries = catalog.filter((m) => m.kind === mode);
  const [model, setModel] = useState(''),
    [busy, lock] = useState(false);
  const [input, setInput] = useState(''),
    [messages, setMessages] = useState<Message[]>([]),
    [system, setSystem] = useState(''),
    [usage, setUsage] = useState(''),
    [error, setError] = useState(''),
    [advanced, toggle] = useState(false);
  const entry =
    entries.find((x) => x.alias === model) ||
    (!model ? entries.find((x) => x.primary) || entries[0] : undefined);
  const audio = mode === 'speech' || mode === 'realtime';
  const picker = useVoicePicker(audio ? entry : undefined, voices, busy);
  const chosen = picker.invalid ? undefined : picker.chosen;
  useLayoutEffect(() => {
    if (audio && !model && entry && active) setModel(entry.alias);
  }, [audio, active, model, entry?.alias]);
  const list = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  useLayoutEffect(() => {
    if (!preferred) return;
    if (mode === 'text') {
      change(preferred.alias);
      return;
    }
    if (busy) {
      notify('正在使用当前模型，请结束后再切换');
      return;
    }
    if (mode === 'transcription') {
      setAsr(!!preferred.asr);
      if (preferred.asr) return;
    }
    if (mode === 'speech') setDesigning(false);
    if (preferred.alias !== model) setError('');
    setModel(preferred.alias);
  }, [preferred]);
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
  const text = mode === 'text';
  return (
    <main className="modality" hidden={!active}>
      <div className="studioBody">
        <div className="studioTitle">
          <h1>{labels[mode]}</h1>
          {mode === 'transcription' && (
            <select aria-label="识别方式" disabled={busy} value={asr ? 'live' : 'file'}
              onChange={e => setAsr(e.target.value === 'live')}>
              <option value="file">文件转写</option>
              <option value="live">实时字幕</option>
            </select>
          )}
          <i />
          {asr || designing ? null : entries.length > 0 ? (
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
                  {audio && x.alias !== x.name ? ' · ' + x.alias : ''}
                </option>
              ))}
            </select>
          ) : (
            <button className="ink" onClick={setup}>
              <Plus />
              配置模型
            </button>
          )}
          {audio && entry && !designing && <VoiceSelect picker={picker} busy={busy} />}
          {mode === 'speech' && (
            <button
              className={designing ? 'active' : 'ink'}
              disabled={busy}
              onClick={() => setDesigning(!designing)}
            >
              <AudioLines />
              {designing ? '返回普通合成' : '设计音色'}
            </button>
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
        {audio && entry && !designing && (
          <VoiceFilters
            picker={picker}
            busy={busy}
            refresh={refresh}
            realtime={mode === 'realtime'}
          />
        )}
        {!asr && !entry && !designing && (
          <div className="notice">
            {entries.length ? (
              '原模型已不可用，请重新选择模型。'
            ) : (
              <>
                尚无可用的{labels[mode]}模型，<button onClick={setup}>去设置</button>
              </>
            )}
          </div>
        )}
        {mode === 'realtime' ? (
          active && <Live entry={chosen ? entry : undefined} voice={chosen?.id ?? ''} lock={lock} />
        ) : mode === 'speech' ? (
          <>
            <div className="standardSpeech" hidden={designing}>
              <Synthesizer
                entry={entry}
                choice={chosen?.kind === 'speech' ? chosen : undefined}
                reject={picker.reject}
                lock={lock}
                active={active && !designing}
              />
            </div>
            {active && designing && (
              <VoiceDesigns
                key={[...new Set(voices.flatMap(v => v.kind === 'speech' ? [v.targetRef] : []))].join()}
                entries={entries}
                lock={lock}
                setup={setup}
              />
            )}
          </>
        ) : mode === 'transcription' ? (
          asr ? active && <Asr preferred={preferred?.asr ? preferred.alias : undefined} lock={lock} setup={setup} /> :
          <Transcription entry={entry} lock={lock} notify={notify} active={active} />
        ) : (
          <>
            {advanced && (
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
            <div className="turns" ref={list}>
              {!messages.length && !busy && (
                <div className="intent">
                  <Feather />
                  <h2>从一个问题开始</h2>
                  <p>本次上下文随每轮请求发送，刷新后清空</p>
                </div>
              )}
              {messages.map((msg, i) => (
                <div key={i} className={msg.role === 'user' ? 'turn user' : 'turn'}>
                  <div className="byline">{msg.role === 'user' ? '你' : entry?.name || '模型'}</div>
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
            {error && <strong role="alert">{error}</strong>}
            <div className="composer">
              <textarea
                aria-label="文本消息"
                maxLength={48000}
                placeholder="输入消息，Ctrl + Enter 发送"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void submit();
                  }
                }}
              />
              <div className="row">
                <p>{usage || '会话仅在此页面保留'}</p>
                <i />
                <button
                  className="primary"
                  onClick={submit}
                  disabled={!input.trim() || busy || !entry}
                >
                  {busy ? '请求中…' : '发送'}
                  <ArrowUp />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
