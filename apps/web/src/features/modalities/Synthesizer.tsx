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
  file?: string;
  ext: string;
};

function waitFor(target: EventTarget, event: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const cleanup = () => {
      target.removeEventListener(event, done);
      target.removeEventListener('error', fail);
      signal.removeEventListener('abort', fail);
    };
    const done = () => {
      cleanup();
      resolve();
    };
    const fail = () => {
      cleanup();
      reject(new Error('播放中断，请核对调用记录'));
    };
    target.addEventListener(event, done);
    target.addEventListener('error', fail);
    signal.addEventListener('abort', fail);
  });
}

// MSE plays the received MP3 frames as they arrive. Only the completed file can be downloaded.
async function playStream(response: Response, signal: AbortSignal, show: (url: string) => void) {
  const media = new MediaSource();
  const opened = waitFor(media, 'sourceopen', signal);
  show(URL.createObjectURL(media));
  await opened;
  const buffer = media.addSourceBuffer('audio/mpeg');
  const reader = response.body!.getReader();
  const chunks: BlobPart[] = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    const bytes = new Uint8Array(value);
    chunks.push(bytes);
    buffer.appendBuffer(bytes);
    await waitFor(buffer, 'updateend', signal);
  }
  media.endOfStream();
  return new Blob(chunks, { type: 'audio/mpeg' });
}

export function Synthesizer({ entry, choice, reject, active, lock }: Props) {
  const [input, setInput] = useState(''),
    [error, fail] = useState(''),
    [clip, setClip] = useState<Clip>();
  const [advanced, toggle] = useState(false),
    [stream, setStream] = useState(false);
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
  const canPlay = typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('audio/mpeg');
  const streaming = stream && caps?.streaming && canPlay;
  const disabled = !input.trim() || !entry || !voice || count > max;
  useEffect(() => {
    if (!instructionsAllowed) instruct('');
  }, [instructionsAllowed]);
  useEffect(() => {
    setFormat('');
    setRate('');
    setSpeed(1);
    setStream(false);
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
    const url = clip?.file;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [clip?.file]);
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
    const live = streaming && !preview;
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
    let playing = '';
    working(true);
    lock(true);
    fail('');
    player.current?.pause();
    if (live || clip?.preview) setClip(undefined);
    try {
      const res = await studioFetch('/studio/audio/speech' + (live ? '/stream' : ''), {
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
          format: streaming ? 'mp3' : format || undefined,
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
      const blob = live
        ? await playStream(res, signal, (url) => {
            playing = url;
            setClip({ ...identity, url, ext: 'mp3' });
          })
        : await res.blob();
      signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      setClip({
        ...identity,
        url: playing || url,
        file: playing ? url : undefined,
        ext: blob.type === 'audio/wav' ? 'wav' : 'mp3',
      });
    } catch (e) {
      if (playing) setClip(undefined);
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
          {caps.streaming && canPlay && (
            <label className="check">
              <input
                type="checkbox"
                checked={stream}
                disabled={busy}
                onChange={(e) => setStream(e.target.checked)}
              />
              边合成边播放
            </label>
          )}
          {caps.formats.length > 1 && (
            <label>
              格式
              <select
                aria-label="音频格式"
                value={streaming ? 'mp3' : format}
                disabled={busy || streaming}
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
            {busy && !audition && !clip.file && clip.ext === 'mp3' && streaming ? (
              <small>正在合成</small>
            ) : (
              <a
                title="AI 合成音频，刷新前请下载"
                download={'speech-' + clip.voice + '.' + clip.ext}
                href={clip.file || clip.url}
              >
                <Download />
                下载音频
              </a>
            )}
          </div>
          <audio
            ref={player}
            key={clip.url}
            controls
            autoPlay={active && (clip.preview || (busy && !audition && !!streaming))}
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
