import WebSocket from 'ws';
import { fields, GatewayError } from './errors.ts';
import type { LiveEvent, LiveSession, Send, TranscriptSession, TranscriptEvent } from './types.ts';

export function connect<E extends LiveEvent | TranscriptEvent>(
  origin: string,
  session: LiveSession | TranscriptSession,
  receive: (event: E, send: Send) => void,
  signal?: AbortSignal,
): Promise<1000> {
  if (signal?.aborted) throw new GatewayError('cancelled');
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      origin.replace('http:', 'ws:') + '/v1/realtime',
      ['gateway.v1', 'ticket.' + session.ticket],
      { agent: false, followRedirects: false, perMessageDeflate: false },
    );
    let ready = false;
    let failure: GatewayError | undefined;
    function stop(error: GatewayError) {
      failure ??= error;
      ws.terminate();
    }
    const abort = () => stop(new GatewayError('cancelled'));
    signal?.addEventListener('abort', abort, { once: true });
    const send: Send = (frame) => {
      if (!ready || failure || ws.readyState !== WebSocket.OPEN) throw new GatewayError('invalid');
      ws.send(typeof frame === 'string' ? JSON.stringify({ type: frame }) : frame);
    };
    ws.on('unexpected-response', (_request, res) => {
      res.destroy();
      stop(
        new GatewayError('http', {
          status: res.statusCode,
          xRequestId: res.headers['x-request-id'] as string | undefined,
        }),
      );
    });
    ws.on('open', () => {
      if (ws.protocol !== 'gateway.v1') stop(new GatewayError('protocol'));
    });
    ws.on('message', (raw, binary) => {
      if (failure) return;
      try {
        const event = binary ? { type: 'audio', data: raw } : JSON.parse(raw.toString());
        if (event.type === 'error') {
          // Preserve both the session error and the following close code.
          failure = new GatewayError('realtime', fields(event));
          return;
        }
        if (event.type === 'ready') {
          if (
            ready ||
            event.transcription !==
              ('transcription' in session ? session.transcription : undefined) ||
            event.inputRate !== session.inputRate ||
            event.outputRate !== session.outputRate
          )
            return stop(new GatewayError('protocol'));
          ready = true;
        }
        if (!ready) return stop(new GatewayError('protocol'));
        if ('transcription' in session) {
          if (
            event.type === 'transcript' ||
            (event.type === 'caption' &&
              (!Number.isSafeInteger(event.turnId) ||
                event.turnId <= 0 ||
                !['input', 'output'].includes(event.direction) ||
                (session.transcription !== 'both' && session.transcription !== event.direction) ||
                typeof event.text !== 'string' ||
                !['partial', 'final'].includes(event.phase) ||
                !['replace', 'append'].includes(event.update) ||
                (event.phase === 'final' && (!event.text.trim() || event.update !== 'replace'))))
          )
            return stop(new GatewayError('protocol'));
        } else if (event.type === 'caption') return stop(new GatewayError('protocol'));
        receive(event, send);
      } catch {
        stop(new GatewayError('protocol'));
      }
    });
    ws.on('error', () => {
      failure ??= new GatewayError('transport');
    });
    ws.on('close', (closeCode) => {
      signal?.removeEventListener('abort', abort);
      ws.removeAllListeners();
      if (failure?.kind === 'realtime')
        reject(new GatewayError('realtime', { ...failure.details, closeCode }));
      else if (failure) reject(failure);
      else if (closeCode !== 1000 || !ready) reject(new GatewayError('transport', { closeCode }));
      else resolve(closeCode);
    });
  });
}
