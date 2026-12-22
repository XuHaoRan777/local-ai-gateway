import type { Origin } from './http.ts';
import WebSocket from 'ws';
import { fields, GatewayError, readDiagnostic, uniqueJSON } from './errors.ts';
import type { AsrSession, AsrEvent, LiveEvent, LiveSession, Send, TranscriptSession, TranscriptEvent } from './types.ts';

export function connect<E extends LiveEvent | TranscriptEvent | AsrEvent>(
  origin: Origin,
  session: LiveSession | TranscriptSession | AsrSession,
  receive: (event: E, send: Send) => void,
  signal?: AbortSignal,
  originalRequestId?: string,
): Promise<1000> {
  const known = { originalRequestId };
  if (signal?.aborted) throw new GatewayError('cancelled', known);
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      origin.url.replace('http:', 'ws:') + session.path,
      ['gateway.v1', 'ticket.' + session.ticket],
      {
        agent: false, followRedirects: false, perMessageDeflate: false,
        headers: origin.authorization ? { Authorization: origin.authorization } : {},
      },
    );
    let ready = false;
    let failure: GatewayError | undefined;
    function stop(error: GatewayError) {
      failure ??= error;
      ws.terminate();
    }
    const abort = () => stop(new GatewayError('cancelled', known));
    signal?.addEventListener('abort', abort, { once: true });
    const send: Send = (frame) => {
      if (!ready || failure || ws.readyState !== WebSocket.OPEN) throw new GatewayError('invalid', known);
      ws.send(typeof frame === 'string' ? JSON.stringify({ type: frame }) : frame);
    };
    ws.on('unexpected-response', (_request, res) => {
      res.destroy();
      stop(
        new GatewayError('http', {
          ...known,
          status: res.statusCode,
          xRequestId: res.headers['x-request-id'] as string | undefined,
        }),
      );
    });
    ws.on('open', () => {
      if (ws.protocol !== 'gateway.v1') stop(new GatewayError('protocol', known));
    });
    ws.on('message', (raw, binary) => {
      if (failure) return;
      try {
        const event = binary ? { type: 'audio', data: raw } : uniqueJSON(raw.toString());
        if (event.type === 'error') {
          // Preserve both the session error and the following close code.
          const diagnostic = readDiagnostic(event.diagnostic);
          if (Object.keys(event).length !== ('diagnostic' in event ? 5 : 4) ||
              typeof event.requestId !== 'string' || !event.requestId ||
              typeof event.code !== 'string' || !event.code ||
              typeof event.message !== 'string' || !event.message ||
              ('diagnostic' in event && (!diagnostic || diagnostic.retryable ||
                (ready && diagnostic.upstreamState === 'not_sent'))))
            return stop(new GatewayError('protocol', known));
          failure = new GatewayError('realtime', { ...known, ...fields(event), diagnostic });
          return;
        }
        if (event.type === 'ready') {
          if (
            ready ||
            event.transcription !==
              ('transcription' in session ? session.transcription : undefined) ||
            event.inputRate !== session.inputRate ||
            event.outputRate !== ('outputRate' in session ? session.outputRate : undefined)
          )
            return stop(new GatewayError('protocol', known));
          ready = true;
        }
        if (!ready) return stop(new GatewayError('protocol', known));
        const asr = session.path === '/v1/realtime/transcription';
        if (asr && (!['ready','turn_started','speech_started','speech_stopped','capture_stopped',
            'done','interrupted','caption'].includes(event.type) ||
            (event.type === 'caption' && (event.direction !== 'input' || event.update !== 'replace'))))
          return stop(new GatewayError('protocol', known));
        if (asr || 'transcription' in session) {
          if (
            event.type === 'transcript' ||
            (event.type === 'caption' &&
              (!Number.isSafeInteger(event.turnId) ||
                event.turnId <= 0 ||
                !['input', 'output'].includes(event.direction) ||
                ('transcription' in session && session.transcription !== 'both' && session.transcription !== event.direction) ||
                typeof event.text !== 'string' ||
                !['partial', 'final'].includes(event.phase) ||
                !['replace', 'append'].includes(event.update) ||
                (event.phase === 'final' && (!event.text.trim() || event.update !== 'replace'))))
          )
            return stop(new GatewayError('protocol', known));
        } else if (event.type === 'caption') return stop(new GatewayError('protocol', known));
        receive(event, send);
      } catch {
        stop(new GatewayError('protocol', known));
      }
    });
    ws.on('error', () => {
      failure ??= new GatewayError('transport', known);
    });
    ws.on('close', (closeCode) => {
      signal?.removeEventListener('abort', abort);
      ws.removeAllListeners();
      if (failure?.kind === 'realtime')
        reject(new GatewayError('realtime', { ...failure.details, closeCode }));
      else if (failure) reject(failure);
      else if (closeCode !== 1000 || !ready) reject(new GatewayError('transport', { ...known, closeCode }));
      else resolve(closeCode);
    });
  });
}
