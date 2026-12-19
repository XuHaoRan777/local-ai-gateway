import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import WebSocket from 'ws';
import type { createGateway } from '../../apps/web/public/gateway.ts';

type Client = ReturnType<typeof createGateway>;
type Connect = Parameters<Client['realtime']['connect']>[0];
type Event = Parameters<Connect['onEvent']>[0];

export async function observe(ai: Client, options: Partial<Connect> = {}) {
  const lifecycle = new EventEmitter();
  const events: Event[] = [];
  const socket = await ai.realtime.connect({
    model: options.model,
    voice: options.voice,
    onEvent(event, ws) {
      events.push(event);
      options.onEvent?.(event, ws);
      if (event.type === 'close') lifecycle.emit('close');
    },
    onAudio: options.onAudio ?? (() => assert.fail('unexpected audio')),
  });
  try {
    await once(lifecycle, 'close', { signal: AbortSignal.timeout(8000) });
    return events;
  } catch {
    socket.close();
    assert.fail('SDK socket did not close after ' + events.map((e) => e.type).join(', '));
  }
}

export async function budgetDenied(ai: Client, code: string) {
  const events = await observe(ai);
  assert.deepEqual(
    events.map((e) => e.type),
    ['error', 'close'],
  );
  assert(events[0].type === 'error' && events[0].code === code && events[0].message);
}

export async function checkTickets(
  base: string,
  ai: Client,
  issued: { ticket: string; path: string; expiresIn: number },
  issuedAt: number,
) {
  const url = base.replace(/^http/, 'ws') + issued.path;
  async function refused(ticket: string) {
    const socket = new WebSocket(url, ['gateway.v1', 'ticket.' + ticket]);
    socket.on('error', () => {});
    const [, res] = await once(socket, 'unexpected-response', {
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(res.statusCode, 403);
    res.resume();
    socket.terminate();
    // Replay the HTTP result to the SDK to exercise its real Node WebSocket handshake.
    const original = globalThis.fetch;
    let calls = 0;
    try {
      globalThis.fetch = async (target) => {
        assert.equal(String(target), base + '/v1/realtime/sessions');
        calls++;
        return Response.json({ ...issued, ticket }, { status: 201 });
      };
      const events = await observe(ai, { model: 'radio' });
      assert.deepEqual(
        events.map((e) => e.type),
        ['error', 'close'],
      );
      assert(!JSON.stringify(events).includes(ticket));
      assert.equal(calls, 1);
    } finally {
      globalThis.fetch = original;
    }
  }
  await refused('0'.repeat(64));
  const pending = globalThis.fetch;
  let used = '';
  try {
    globalThis.fetch = async (target, init) => {
      const res = await pending(target, init);
      if (String(target).endsWith('/sessions')) used = (await res.clone().json()).ticket;
      return res;
    };
    const events = await observe(ai, {
      voice: 'alloy',
      onEvent: (e, ws) => {
        if (e.type === 'ready') ws.close();
      },
    });
    assert.equal(events[0].type, 'ready');
  } finally {
    globalThis.fetch = pending;
  }
  assert(used);
  await refused(used);
  assert.equal(issued.expiresIn, 30);
  await wait(Math.max(0, issuedAt + 30500 - Date.now()));
  await refused(issued.ticket);
  console.log('PASS invalid, reused and expired tickets give HTTP 403 and SDK error/close');
}
