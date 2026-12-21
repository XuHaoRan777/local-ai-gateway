import type { Check, TestTicket } from '@gateway/contracts/capability-tests';

export type MicAction = { label: string; click?: () => void };

// 只消费已签发的一次票据。建连与申请麦克风是两个独立的用户动作。
export function connect(
  ticket: TestTicket,
  id: Check,
  signal: AbortSignal,
  update: (action?: MicAction) => void,
  ready: () => void,
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const ws = new WebSocket(location.origin.replace(/^http/, 'ws') + ticket.path, [
      'gateway.v1',
      'ticket.' + ticket.ticket,
    ]);
    ws.binaryType = 'arraybuffer';
    let context: AudioContext | undefined;
    let mic: MediaStream | undefined;
    let node: AudioWorkletNode | undefined;
    let timer: number | undefined;
    let interrupted = false;
    let closed = false;
    let ending = false;
    const auto = id === 'realtime_auto';
    function release() {
      window.clearTimeout(timer);
      if (node) node.port.onmessage = null;
      node?.disconnect();
      node = undefined;
      mic?.getTracks().forEach((track) => track.stop());
      mic = undefined;
      if (context) void context.close();
      context = undefined;
    }
    function finish(message?: string) {
      if (closed) return;
      closed = true;
      signal.removeEventListener('abort', abort);
      release();
      update();
      ws.close();
      if (message) reject(new Error(message));
      else resolve();
    }
    const abort = () => finish('已停止');
    signal.addEventListener('abort', abort, { once: true });
    const control = (type: string) => {
      if (ws.readyState !== WebSocket.OPEN) return finish('实时连接已断开');
      ws.send(JSON.stringify({ type }));
    };
    function submit() {
      update({ label: '等待本轮结束…' });
      if (node) node.port.onmessage = null;
      release();
      control('commit');
      if (id === 'realtime_interrupt' && !interrupted) control('interrupt');
    }
    async function start() {
      if (closed || context) return;
      update({ label: '等待麦克风授权…' });
      try {
        const capture = (context = new AudioContext({ sampleRate: ticket.inputRate }));
        await capture.audioWorklet.addModule('/capture.js');
        if (closed) return;
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        });
        if (closed) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        mic = stream;
        stream.getAudioTracks()[0].onended = () => finish('麦克风已断开');
        await capture.resume();
        if (closed) return;
        const current = (node = new AudioWorkletNode(capture, 'gateway-capture'));
        control('start');
        current.port.onmessage = (event) => {
          if (node !== current || closed) return;
          if (event.data === null) return submit();
          if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 512000)
            return finish('录音传输中断');
          ws.send(event.data.buffer);
        };
        capture.createMediaStreamSource(stream).connect(current);
        current.connect(capture.destination);
        const stop = () => {
          update({ label: '正在停止收音…' });
          current.port.postMessage('flush');
        };
        timer = window.setTimeout(stop, 59000);
        update({ label: auto ? '自动断句中 · 停止收音' : '结束发言并提交', click: stop });
      } catch {
        finish('无法收音，请检查设备和麦克风权限');
      }
    }
    update({ label: '正在连接…' });
    ws.onmessage = ({ data }) => {
      if (closed || data instanceof ArrayBuffer) return;
      const message = JSON.parse(data);
      if (message.type === 'ready') {
        ready();
        update({ label: '开始收音', click: start });
      }
      if (auto && message.type === 'speech_stopped' && node) submit();
      if (message.type === 'interrupted' && id === 'realtime_interrupt' && !interrupted) {
        interrupted = true;
        update({ label: '已打断 · 开始第二轮收音', click: start });
      } else if (
        message.type === 'done' ||
        message.type === 'interrupted' ||
        (message.type === 'capture_stopped' && !message.waiting)
      ) {
        release();
        if (!ending) control('close');
        ending = true;
        update({ label: '正在结束会话…' });
      }
    };
    ws.onclose = (event) =>
      finish(event.code === 1000 && ending ? undefined : '会话中断，请核对本项记录');
    ws.onerror = () => finish('实时握手失败，请重新核对配置');
  });
}
