import { studioFetch } from '../../api/access';
import React, { useEffect, useRef, useState } from 'react';
import type { StudioVoice } from '@gateway/contracts/voices';
import { Headphones, AudioLines, Download, SlidersHorizontal, Square } from 'lucide-react';
import type { Entry } from '@gateway/contracts/catalog';

type Props = {
  entry?: Entry;
  choice?: Extract<StudioVoice, { kind: 'speech' }>;
  reject: () => void;
  active: boolean;
  lock: (v: boolean) => void;
};
type Clip = {
  preview: boolean;
  alias: string;
  id: string;
  name: string;
  voice: string;
  url: string;
  ext: string;
};

export function Synthesizer({ entry, choice, reject, active, lock }: Props) {
  const [input, setInput] = useState(''),
    [error, fail] = useState(''),
    [clip, setClip] = useState<Clip>();
  const [advanced, toggle] = useState(false);
  const [speed, setSpeed] = useState(1),
    [format, setFormat] = useState(''),
    [rate, setRate] = useState('');
  const [volume, setVolume] = useState(50),
    [pitch, setPitch] = useState(1),
    [instructions, instruct] = useState('');
  const [busy, working] = useState(false);
  const pending = useRef<AbortController>(null);
  const player = useRef<HTMLAudioElement>(null);
  const voice = choice?.id;
  const caps = entry?.capabilities;
  const [audition, previewing] = useState(false);
  const instructionsAllowed = !!choice?.limits.speech.maxInstructionsLength;
  const [playingClip, setPlaying] = useState(false);
  const max = caps?.maxInputLength ?? 4000;
  const count = [...input].length;
  const disabled = !input.trim() || !entry || !voice || count > max;
  useEffect(() => {
    if (!instructionsAllowed) instruct('');
  }, [instructionsAllowed]);
  useEffect(() => {
    setFormat('');
    setRate('');
    setSpeed(1);
    setVolume(50);
    setPitch(1);
    instruct('');
    if (choice) fail('');
  }, [entry?.alias, choice?.targetRef]);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    const url = clip?.url;
    const audio = player.current;
    return () => {
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      if (url) URL.revokeObjectURL(url);
    };
  }, [clip?.url]);
  useEffect(() => {
    if (!active) player.current?.pause();
  }, [active, clip?.url]);

  useEffect(() => {
    if (!clip?.preview) return;
    if (!active || clip.alias !== entry?.alias || clip.id !== voice) {
      player.current?.pause();
      setClip(undefined);
    }
  }, [active, entry?.alias, voice, clip]);

  async function submit(preview: boolean) {
    if (disabled || !entry || !choice || pending.current || (preview && !choice.targetRef)) return;
    const controller = (pending.current = new AbortController());
    const { signal } = controller;
    const identity = {
      name: entry.name,
      alias: entry.alias,
      voice: choice.name,
      id: choice.id,
      preview,
    };
    previewing(preview);
    setPlaying(false);
    working(true);
    lock(true);
    fail('');
    player.current?.pause();
    if (clip?.preview) setClip(undefined);
    try {
      const res = await studioFetch('/studio/audio/speech', {
        method: 'POST',
        signal,
        headers: {
          'X-Studio': '1',
          'Content-Type': 'application/json',
          ...(preview ? { 'X-Studio-Target': choice.targetRef } : {}),
        },
        body: JSON.stringify({
          model: entry.alias,
          input,
          voice,
          speed: entry.speed ? speed : undefined,
          format: format || undefined,
          sampleRate: caps?.sampleRates.length && rate ? Number(rate) : undefined,
          volume: caps?.volume && volume !== 50 ? volume : undefined,
          pitch: caps?.pitch && pitch !== 1 ? pitch : undefined,
          instructions: instructionsAllowed && instructions.trim() ? instructions : undefined,
        }),
      });
      if (!res.ok) {
        if (preview && res.status === 409) {
          reject();
          throw new Error('发送目标已变更，请刷新目录并重选音色。');
        }
        const { message, code } = await res.json();
        throw new Error(message + '（' + code + '）');
      }
      const blob = await res.blob();
      signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      setClip({
        ...identity,
        url,
        ext: blob.type === 'audio/wav' ? 'wav' : 'mp3',
      });
    } catch (e) {
      fail(
        signal.aborted
          ? '已取消合成，厂商可能已受理请求'
          : e instanceof TypeError
            ? '连接中断，请先核对调用记录，避免重复计费'
            : e instanceof Error
              ? e.message
              : '合成中断，请核对调用记录',
      );
      controller.abort();
    } finally {
      pending.current = null;
      working(false);
      previewing(false);
      lock(false);
    }
  }

  return (
    <>
      <div className="script synthesisScript">
        <label>
          朗读文本
          <span className={count > max ? 'overLimit' : ''}>
            {count} / {max}
          </span>
        </label>
        <textarea
          aria-label="朗读文本"
          readOnly={busy}
          placeholder="输入或粘贴需要朗读的内容…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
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
              disabled={busy}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
            />
            {speed.toFixed(1)}×
          </label>
        )}
      </div>
      {caps && (
        <div className="soundOptions">
          {caps.formats.length > 1 && (
            <label>
              格式
              <select
                aria-label="音频格式"
                value={format}
                disabled={busy}
                onChange={(e) => setFormat(e.target.value)}
              >
                <option value="">自动</option>
                {caps.formats.map((f) => (
                  <option key={f} value={f}>
                    {f.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!!caps.sampleRates.length && (
            <label>
              采样率
              <select
                aria-label="采样率"
                value={rate}
                disabled={busy}
                onChange={(e) => setRate(e.target.value)}
              >
                <option value="">默认</option>
                {caps.sampleRates.map((n) => (
                  <option key={n} value={n}>
                    {n / 1000} kHz
                  </option>
                ))}
              </select>
            </label>
          )}
          {(instructionsAllowed || caps.pitch || caps.volume) && (
            <button aria-expanded={advanced} onClick={() => toggle(!advanced)}>
              <SlidersHorizontal />
              声音设置
            </button>
          )}
        </div>
      )}
      {advanced && caps && (instructionsAllowed || caps.pitch || caps.volume) && (
        <div className="soundOptions system">
          {caps.pitch && (
            <label>
              音调
              <input
                type="range"
                min=".5"
                max="2"
                step=".1"
                value={pitch}
                disabled={busy}
                onChange={(e) => setPitch(Number(e.target.value))}
              />
              {pitch.toFixed(1)}×
            </label>
          )}
          {caps.volume && (
            <label>
              音量
              <input
                type="range"
                min="0"
                max="100"
                value={volume}
                disabled={busy}
                onChange={(e) => setVolume(Number(e.target.value))}
              />
              {volume}
            </label>
          )}
          {instructionsAllowed && (
            <label className="direction">
              朗读指令
              <input
                type="text"
                disabled={busy}
                maxLength={4096}
                value={instructions}
                placeholder="例如，平静地讲述，句尾稍作停顿"
                onChange={(e) => instruct(e.target.value)}
              />
            </label>
          )}
        </div>
      )}
      {(error || count > max) && (
        <strong role="alert">{count > max ? '超出当前型号上限，请缩短文本后再合成' : error}</strong>
      )}
      <div className="synth row">
        <p>
          {choice && entry ? (
            <>
              将发送给 {entry.name}（{entry.alias}） · {choice.name}，可能计费
            </>
          ) : (
            '请先选择模型和音色'
          )}
          {choice && !choice.targetRef && ' · 缺少试听标识，请刷新目录'}
        </p>
        <i />
        {busy ? (
          <button onClick={() => pending.current?.abort()}>
            <Square />
            {audition ? '取消试听' : '取消合成'}
          </button>
        ) : (
          <>
            <button
              className="ink"
              title="发送当前文本，整段合成后播放"
              disabled={disabled || !choice?.targetRef}
              onClick={(e) => {
                if (e.detail < 2) void submit(true);
              }}
            >
              <Headphones />
              试听音色
            </button>
            <button className="primary" onClick={() => submit(false)} disabled={disabled}>
              合成语音
              <AudioLines />
            </button>
          </>
        )}
      </div>
      {clip && (
        <div className="clip" aria-label="AI 合成音频">
          <div className="row">
            <b>
              {clip.preview && '试听 · '}
              {clip.name} · {clip.voice}
              {clip.preview && '（' + clip.alias + ' / ' + clip.id + '）'}
            </b>
            <i />
            {clip.preview && (
              <button
                onClick={() => {
                  const audio = player.current;
                  if (!audio) return;
                  audio.pause();
                  audio.currentTime = 0;
                  if (!playingClip) void audio.play().catch(() => fail('播放失败，请下载后检查'));
                }}
              >
                {playingClip ? (
                  <>
                    <Square />
                    停止播放
                  </>
                ) : (
                  <>
                    <Headphones />
                    本地重播
                  </>
                )}
              </button>
            )}
            <a
              title="AI 合成音频，刷新前请下载"
              download={'speech-' + clip.voice + '.' + clip.ext}
              href={clip.url}
            >
              <Download />
              下载音频
            </a>
          </div>
          <audio
            ref={player}
            key={clip.url}
            controls
            autoPlay={active && clip.preview}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => fail('浏览器无法播放此音频，请下载后检查')}
            src={clip.url}
          />
        </div>
      )}
    </>
  );
}
