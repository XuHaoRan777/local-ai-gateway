import React, { useEffect, useRef, useState } from 'react';
import { Mic, Phone, PhoneOff, Square, AudioLines, Volume2 } from 'lucide-react';
import { api } from '../../api/studio';
import type { Entry } from '@gateway/contracts/catalog';
type Stage = 'idle' | 'connecting' | 'ready' | 'permission' | 'record' | 'waiting' | 'playing';
const labels = {
  idle: '开始实时对话',
  connecting: '正在连接',
  ready: '可以开始说话',
  permission: '等待麦克风授权',
  record: '正在聆听',
  waiting: '等待回复',
  playing: '正在播放',
};
class Call {
  socket?: WebSocket;
  node?: AudioWorkletNode;
  mic?: MediaStream;
  next = 0;
  count = 0;
  closed = false;
  speaker: AudioContext;
  capture?: AudioContext;
  inputRate = 0;
  outputRate = 0;
  recordTimer?: number;
  completeTimer?: number;
  constructor(
    readonly stage: (s: Stage) => void,
    readonly write: (s: string) => void,
    readonly fail: (s: string) => void,
    readonly level: (v: number) => void,
  ) {
    this.speaker = new AudioContext();
  }
  async connect(model: string, voice: string) {
    this.stage('connecting');
    try {
      await this.speaker.resume();
      const s = await api('realtime/sessions', { model, voice });
      if (this.closed) return;
      this.inputRate = s.inputRate;
      this.outputRate = s.outputRate;
      const socket = (this.socket = new WebSocket(location.origin.replace(/^http/, 'ws') + s.path, [
        'gateway.v1',
        'ticket.' + s.ticket,
      ]));
      socket.binaryType = 'arraybuffer';
      socket.onclose = () => {
        if (!this.closed) this.finish('会话已断开，请重新连接');
      };
      socket.onerror = () => this.finish('无法建立实时连接');
      socket.onmessage = (e) => {
        if (this.closed) return;
        if (e.data instanceof ArrayBuffer) {
          const samples = new Int16Array(e.data);
          const buffer = this.speaker.createBuffer(1, samples.length, this.outputRate);
          const channel = buffer.getChannelData(0);
          let peak = 0;
          for (let i = 0; i < samples.length; i++) {
            channel[i] = samples[i] / 32768;
            peak = Math.max(peak, Math.abs(channel[i]));
          }
          const source = this.speaker.createBufferSource();
          source.buffer = buffer;
          source.connect(this.speaker.destination);
          this.next = Math.max(this.next, this.speaker.currentTime + 0.025);
          source.start(this.next);
          this.next += buffer.duration;
          this.level(peak);
          this.stage('playing');
          return;
        }
        const msg = JSON.parse(e.data);
        if (msg.type === 'ready') this.stage('ready');
        if (msg.type === 'error') this.finish(msg.message);
        if (msg.type === 'transcript') this.write(msg.data);
        if (msg.type === 'done' || msg.type === 'interrupted') {
          window.clearTimeout(this.completeTimer);
          this.completeTimer = window.setTimeout(
            () => {
              if (!this.closed) {
                this.stage('ready');
                this.level(0);
              }
            },
            Math.max(0, this.next - this.speaker.currentTime) * 1000,
          );
        }
      };
    } catch (e: any) {
      this.finish(e.message || '无法打开音频设备');
    }
  }
  async start() {
    this.stage('permission');
    try {
      await this.speaker.resume();
      const capture = (this.capture = new AudioContext({ sampleRate: this.inputRate }));
      await capture.audioWorklet.addModule('/capture.js');
      if (this.closed) return;
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      if (this.closed) {
        mic.getTracks().forEach((x) => x.stop());
        return;
      }
      this.mic = mic;
      await capture.resume();
      if (this.closed) return;
      mic.getAudioTracks()[0].onended = () => this.finish('麦克风已断开');
      const node = (this.node = new AudioWorkletNode(capture, 'gateway-capture'));
      this.count = 0;
      this.stage('record');
      this.write('');
      this.socket!.send(JSON.stringify({ type: 'start' }));
      node.port.onmessage = (e) => {
        if (this.closed) return;
        if (e.data === null) {
          this.stopMic();
          if (this.count < this.inputRate * 0.1) return this.finish('录音过短，请重新连接并发言');
          this.socket!.send(JSON.stringify({ type: 'commit' }));
          this.stage('waiting');
          this.level(0);
          return;
        }
        if (
          !this.socket ||
          this.socket.readyState !== WebSocket.OPEN ||
          this.socket.bufferedAmount > 512000
        )
          return this.finish('音频发送中断');
        this.count += e.data.length;
        let peak = 0;
        for (const n of e.data) peak = Math.max(peak, Math.abs(n) / 32768);
        this.level(peak);
        this.socket.send(e.data.buffer);
      };
      capture.createMediaStreamSource(mic).connect(node);
      node.connect(capture.destination);
      this.recordTimer = window.setTimeout(() => this.commit(), 59000);
    } catch {
      this.finish('无法使用麦克风，请检查浏览器权限和音频设备');
    }
  }
  commit() {
    if (!this.closed && this.node) {
      window.clearTimeout(this.recordTimer);
      this.stage('waiting');
      this.node.port.postMessage('flush');
    }
  }
  stopMic() {
    window.clearTimeout(this.recordTimer);
    this.mic?.getTracks().forEach((x) => x.stop());
    this.mic = undefined;
    this.node?.disconnect();
    this.node = undefined;
    if (this.capture) {
      void this.capture.close();
      this.capture = undefined;
    }
  }
  finish(message?: string) {
    if (this.closed) return;
    this.closed = true;
    window.clearTimeout(this.completeTimer);
    this.stopMic();
    this.socket?.close();
    void this.speaker.close();
    this.level(0);
    this.stage('idle');
    if (message) this.fail(message);
  }
}
export function Live({
  entry,
  voice,
  lock,
}: {
  entry?: Entry;
  voice: string;
  lock: (active: boolean) => void;
}) {
  const call = useRef<Call | null>(null);
  const [stage, set] = useState<Stage>('idle'),
    [transcript, write] = useState(''),
    [error, fail] = useState(''),
    [level, meter] = useState(0),
    [elapsed, time] = useState(0);
  const active = stage !== 'idle';
  useEffect(() => {
    lock(active);
    if (active) {
      const start = Date.now();
      const timer = setInterval(() => time(Math.floor((Date.now() - start) / 1000)), 1000);
      return () => clearInterval(timer);
    }
  }, [active]);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) call.current?.finish('页面已隐藏，实时会话已断开');
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      call.current?.finish();
      lock(false);
    };
  }, []);
  function connect() {
    if (!entry || active) return;
    fail('');
    write('');
    time(0);
    try {
      call.current = new Call(set, (s) => write((old) => (s ? old + s : '')), fail, meter);
      void call.current.connect(entry.alias, voice);
    } catch {
      fail('当前浏览器不支持 Web Audio');
    }
  }
  return (
    <div className="livePanel">
      <div className="liveStatus">
        <em className={active ? '' : 'muted'} />
        {stage === 'connecting'
          ? '连接中'
          : active
            ? '已连接 · ' +
              String(Math.floor(elapsed / 60)).padStart(2, '0') +
              ':' +
              String(elapsed % 60).padStart(2, '0')
            : '未连接'}
        <i />
        {entry && <span>{entry.inputRate! / 1000} kHz 输入 · 24 kHz 输出</span>}
      </div>
      <div className="liveCenter">
        <div className={'micMark live-' + stage}>
          {stage === 'playing' ? <Volume2 /> : stage === 'record' ? <Mic /> : <AudioLines />}
        </div>
        <h2>{labels[stage]}</h2>
        <p>
          {stage === 'idle'
            ? '连接后点击「开始说话」才会发送麦克风音频'
            : stage === 'record'
              ? '点击「结束发言」发送本轮，最长 60 秒'
              : stage === 'ready'
                ? '麦克风已关闭，可以继续下一轮'
                : '实时音频不在本机留存'}
        </p>
        <div className="signal" aria-hidden>
          {Array.from({ length: 45 }, (_, i) => (
            <span
              key={i}
              style={{ height: 3 + Math.min(1, level * 4) * (9 + 29 * Math.abs(Math.sin(i * 9.3))) }}
            />
          ))}
        </div>
        {transcript && <p className="transcript">{transcript}</p>}
        {error && <strong role="alert">{error}</strong>}
      </div>
      <div className="callActions">
        {!active ? (
          <button className="primary" disabled={!entry} onClick={connect}>
            <Phone />
            连接会话
          </button>
        ) : (
          <>
            {stage === 'record' ? (
              <button className="primary" onClick={() => call.current?.commit()}>
                <Square />
                结束发言
              </button>
            ) : (
              <button
                className="primary"
                disabled={stage !== 'ready'}
                onClick={() => call.current?.start()}
              >
                <Mic />
                开始说话
              </button>
            )}
            <button onClick={() => call.current?.finish()}>
              <PhoneOff />
              断开
            </button>
          </>
        )}
      </div>
    </div>
  );
}
