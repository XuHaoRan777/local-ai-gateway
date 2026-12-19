// Node 24+ server-side client. Pass only a local project token. Do not expose it to a web page.
export function gateway(token: string, base = 'http://127.0.0.1:8787') {
  async function request(path: string, payload?: unknown) {
    const res = await fetch(base + '/v1/' + path, {
      method: payload ? 'POST' : 'GET',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + token,
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (!res.ok) throw new Error(await res.text());
    return res;
  }
  return {
    async usage() {
      return (await request('usage')).json() as Promise<{
        month: string;
        currency: 'CNY';
        project: string;
        amount: string | null;
        available: string | null;
        held: string;
        cost: string;
        unknown: number;
        uncovered: number;
        calls: number;
        success: number;
        failed: number;
        active: number;
        blocked: number;
      }>;
    },
    async models() {
      return (await request('models')).json();
    },
    async text(model: string, prompt: string) {
      const reply = (await (
        await request('chat/completions', { model, messages: [{ role: 'user', content: prompt }] })
      ).json()) as { choices: { message: { content: string } }[] };
      return reply.choices[0].message.content;
    },
    async speech(model: string, input: string, voice?: string) {
      const result = await request('audio/speech', { model, input, voice });
      return {
        mime: result.headers.get('Content-Type'),
        bytes: new Uint8Array(await result.arrayBuffer()),
      };
    },
    // Use onEvent to handle ready, transcript, done, interrupted, error and close.
    async live(
      model: string,
      onEvent: (
        event: {
          type: string;
          data?: string;
          message?: string;
          code?: string;
          inputRate?: number;
          outputRate?: number;
        },
        socket: WebSocket,
      ) => void,
      onAudio: (pcm: ArrayBuffer) => void,
      voice?: string,
    ) {
      const session = (await (await request('realtime/sessions', { model, voice })).json()) as {
        ticket: string;
        path: string;
      };
      const socket = new WebSocket(base.replace(/^http/, 'ws') + session.path, [
        'gateway.v1',
        'ticket.' + session.ticket,
      ]);
      socket.binaryType = 'arraybuffer';
      socket.onmessage = (e) =>
        typeof e.data === 'string' ? onEvent(JSON.parse(e.data), socket) : onAudio(e.data);
      socket.onerror = () => onEvent({ type: 'error', message: '实时连接失败' }, socket);
      socket.onclose = () => onEvent({ type: 'close' }, socket);
      return socket;
    },
  };
}
