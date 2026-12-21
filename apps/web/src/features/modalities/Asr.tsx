import React, { useEffect, useRef, useState } from 'react';
import { AudioLines, Mic, Square } from 'lucide-react';
import { api } from '../../api/studio';
import type { RealtimeTarget } from '@gateway/contracts/realtime';
import type { SavedModel } from '../settings/modelConfig';
import { Captions, updateCaptions, type CaptionRow } from './Captions';

type Target = RealtimeTarget & { destination: string };
type State = 'idle' | 'connecting' | 'ready' | 'permission' | 'record' | 'stopping' | 'closing';
type Session = {
  controller: AbortController;
  socket?: WebSocket;
  mic?: MediaStream;
  node?: AudioWorkletNode;
  context?: AudioContext;
  closing?: boolean;
};

function release(s: Session) {
  s.mic?.getTracks().forEach((track) => track.stop());
  if (s.node) s.node.port.onmessage = null;
  s.node?.disconnect();
  void s.context?.close();
  s.node = s.context = s.mic = undefined;
}

export function Asr({
  preferred,
  lock,
  setup,
}: {
  preferred?: string;
  lock: (busy: boolean) => void;
  setup: () => void;
}) {
  const current = useRef<Session | undefined>(undefined);
  const [targets, setTargets] = useState<Target[]>([]);
  const [alias, choose] = useState(preferred ?? '');
  const [auto, automatic] = useState(false);
  const [state, set] = useState<State>('idle');
  const [rows, display] = useState<CaptionRow[]>([]);
  const [error, fail] = useState('');
  const target = targets.find((t) => t.alias === alias);
  const busy = state !== 'idle';
  const [speaking, markSpeech] = useState(false);
  const recording = state === 'record' || state === 'stopping';
  const pending = rows.some(
    (row, i) => row.status === 'active' && (i < rows.length - 1 || !(auto ? speaking : recording)),
  );

  useEffect(() => {
    let live = true;
    void api('settings')
      .then(
        ({
          realtimeTargets,
          models,
        }: {
          realtimeTargets: RealtimeTarget[];
          models: SavedModel[];
        }) => {
          if (!live) return;
          const list = realtimeTargets
            .filter((t) => t.operation === 'realtime_asr')
            .map((t) => ({
              ...t,
              destination: models.find((m) => m.alias === t.alias)!.endpoint.base,
            }));
          setTargets(list);
          choose(preferred ?? list[0]?.alias ?? '');
        },
      )
      .catch(() => {
        if (live) fail('无法读取实时识别配置，请刷新');
      });
    const hide = () => {
      if (document.hidden) stop('页面已隐藏，实时识别已断开');
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', hide);
      stop();
    };
  }, [preferred]);

  function stop(message = '') {
    const s = current.current;
    if (!s) return;
    current.current = undefined;
    release(s);
    s.controller.abort();
    s.socket?.close();
    display([]);
    markSpeech(false);
    lock(false);
    set('idle');
    fail(message);
  }

  async function connect() {
    if (current.current || !target) return;
    const s: Session = { controller: new AbortController() };
    current.current = s;
    lock(true);
    fail('');
    set('connecting');
    try {
      const t = await api(
        'realtime/transcription-sessions',
        { model: alias, mode: auto ? 'auto' : 'manual' },
        'POST',
        undefined,
        { targetRef: target.targetRef, signal: s.controller.signal },
      );
      if (current.current !== s) return;
      const socket = (s.socket = new WebSocket(location.origin.replace(/^http/, 'ws') + t.path, [
        'gateway.v1',
        'ticket.' + t.ticket,
      ]));
      socket.onclose = (e) => {
        if (current.current === s)
          stop(s.closing && e.code === 1000 ? '' : '识别会话已断开，请重新连接');
      };
      socket.onerror = () => {
        if (current.current === s) stop('无法连接识别服务');
      };
      socket.onmessage = (e) => {
        if (current.current !== s) return;
        const event = JSON.parse(e.data);
        if (event.type === 'error') return stop(event.message);
        if (s.closing) return;
        if (event.type === 'ready' || event.type === 'capture_stopped') set('ready');
        if (event.type === 'speech_started' || event.type === 'speech_stopped')
          markSpeech(event.type === 'speech_started');
        if (event.turnId) display((old) => updateCaptions(old, event));
      };
    } catch (e) {
      if (current.current === s) stop(e instanceof Error ? e.message : '无法开始识别');
    }
  }

  async function start() {
    const s = current.current;
    if (!s || s.context || state !== 'ready') return;
    set('permission');
    try {
      const context = (s.context = new AudioContext({ sampleRate: 16000 }));
      await context.audioWorklet.addModule('/capture.js');
      if (s !== current.current || s.closing) return;
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      if (s !== current.current || s.closing) return mic.getTracks().forEach((t) => t.stop());
      s.mic = mic;
      await context.resume();
      if (s !== current.current || s.closing) return;
      mic.getAudioTracks()[0].onended = () => {
        if (s.mic === mic) stop('麦克风已断开');
      };
      const node = (s.node = new AudioWorkletNode(context, 'gateway-capture'));
      s.socket!.send('{"type":"start"}');
      node.port.onmessage = (e) => {
        if (s.node !== node) return;
        if (s.socket?.readyState !== WebSocket.OPEN || s.socket.bufferedAmount > 512000)
          return stop('音频发送中断');
        if (e.data !== null) return s.socket.send(e.data.buffer);
        release(s);
        s.socket.send('{"type":"commit"}');
        if (!auto) set('ready');
      };
      context.createMediaStreamSource(mic).connect(node);
      node.connect(context.destination);
      set('record');
    } catch {
      if (current.current === s && !s.closing) stop('无法使用麦克风，请核对权限和设备');
    }
  }

  function close() {
    const s = current.current;
    if (!s || state === 'connecting' || s.socket?.readyState !== WebSocket.OPEN) return stop();
    s.closing = true;
    release(s);
    set('closing');
    display([]);
    s.socket.send('{"type":"close"}');
  }

  return (
    <div className="livePanel asrPanel">
      <div className="studioTitle">
        <label className="captionChoice">
          实时识别模型
          <select
            aria-label="实时识别模型"
            disabled={busy || !targets.length}
            value={alias}
            onChange={(e) => {
              choose(e.target.value);
              fail('');
            }}
          >
            {!target && <option value="">请选择已启用的配置</option>}
            {targets.map((t) => (
              <option key={t.alias} value={t.alias}>
                {t.alias}
              </option>
            ))}
          </select>
        </label>
        <i />
        <label className="check">
          <input
            type="checkbox"
            disabled={busy}
            checked={auto}
            onChange={(e) => automatic(e.target.checked)}
          />
          自动断句
        </label>
      </div>
      {target && (
        <p className="captionNotice">
          {target.destination} · {target.notice}
        </p>
      )}
      <div className="liveCenter">
        <div className={'micMark live-' + state}>
          {state === 'record' ? <Mic /> : <AudioLines />}
        </div>
        <h2>
          {!target
            ? '暂无可用的实时识别目标'
            : {
                idle: '只识别语音，不生成回复',
                connecting: '正在连接',
                permission: '等待麦克风授权',
                ready: pending ? '正在识别，可以继续说话' : '麦克风已关闭',
                stopping: '正在停止收音',
                record: auto ? '自动收音中，停顿后分轮提交' : '正在收音，停止后提交本轮',
                closing: '等待已提交的识别结束',
              }[state]}
        </h2>
        <p>16 kHz 单声道 · 每次会话累计最多提交 60 秒 · 结束后清空字幕</p>
        {error && <strong role="alert">{error}</strong>}
      </div>
      <Captions rows={rows} />
      <div className="callActions">
        {!target && <button onClick={setup}>配置实时识别</button>}
        {target && !busy && (
          <button className="primary" onClick={connect}>
            确认并连接识别
          </button>
        )}
        {busy && (
          <>
            {pending && (
              <button onClick={() => current.current?.socket?.send('{"type":"interrupt"}')}>
                打断等待
              </button>
            )}
            {state === 'record' ? (
              <button
                className="primary"
                onClick={() => {
                  set('stopping');
                  current.current?.node?.port.postMessage('flush');
                }}
              >
                <Square />
                停止收音
              </button>
            ) : (
              <button className="primary" disabled={state !== 'ready'} onClick={start}>
                <Mic />
                开始收音
              </button>
            )}
            <button disabled={state === 'closing'} onClick={close}>
              结束会话
            </button>
          </>
        )}
      </div>
    </div>
  );
}
