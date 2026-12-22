import assert from 'node:assert/strict';
import { once, on } from 'node:events';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { stats, usage } from './public-helpers.ts';
import { disconnectedRequest, holdCalls, sql } from './legacy-fixture.ts';
import { waitUntil } from './vision.ts';

export function liveFixture(
  wsURL: string,
  alias: string,
  route: string,
  issue: () => Promise<{ ticket: string }>,
) {
  assert.match(alias, /^[a-z-]+$/);
  const state = async () => [await stats(), await usage(), sql('select count(*) from calls')];
  type Ticket = { ticket: string };
  const offer = (t: Ticket) => ['gateway.v1', 'ticket.' + t.ticket];
  async function refuse(t: Ticket, headers = {}, path = '', protocols = offer(t)) {
    const socket = new WebSocket(wsURL + path, protocols, { headers });
    socket.on('error', () => {});
    const [, res] = await once(socket, 'unexpected-response', {
      signal: AbortSignal.timeout(4000),
    });
    assert.equal(res.statusCode, 403);
    assert.equal(res.headers['x-request-id'], undefined);
    assert.equal(res.headers['x-original-request-id'], undefined);
    assert.equal(res.headers['x-upstream-state'], undefined);
    res.resume();
    socket.terminate();
  }
  function open(t: Ticket, headers = {}) {
    const socket = new WebSocket(wsURL, offer(t), { headers });
    const stream = on(socket, 'message', { signal: AbortSignal.timeout(22000), close: ['close'] });
    const close = once(socket, 'close');
    const send = (type: string) => socket.send(JSON.stringify({ type }));
    const next = async (type?: string) => {
      const { value } = await stream.next();
      assert(value, 'closed before ' + type);
      const [data, binary] = value;
      const msg = binary ? { type: 'audio' } : JSON.parse(data.toString());
      if (type) assert.equal(msg.type, type, JSON.stringify(msg));
      return msg;
    };
    const say = () => {
      send('start');
      socket.send(Buffer.alloc(6400, 8));
      send('commit');
    };
    async function end() {
      send('close');
      assert.equal((await close)[0], 1000);
    }
    return { socket, send, next, close, say, end };
  }
  async function racing() {
    const ticket = await issue();
    const before = await stats();
    async function race() {
      const ws = new WebSocket(wsURL, offer(ticket));
      ws.on('error', () => {});
      return new Promise<WebSocket | undefined>((resolve) => {
        ws.once('unexpected-response', (_, res) => {
          assert.equal(res.statusCode, 403);
          res.resume();
          ws.terminate();
          resolve(undefined);
        });
        ws.once('message', (data) => {
          assert.equal(JSON.parse(data.toString()).type, 'ready');
          resolve(ws);
        });
      });
    }
    const winners = (await Promise.all([race(), race()])).filter(Boolean);
    assert.equal(winners.length, 1);
    const second = open(await issue());
    await second.next('ready');
    const busy = open(await issue(), { 'X-Error-Details': '1' });
    const error = await busy.next('error');
    assert.equal(error.code, 'BUSY');
    assert.equal(error.diagnostic, undefined);
    assert.equal((await stats())[route], before[route] + 2);
    winners[0]!.close();
    await second.end();
    await waitUntil(async () => !(await usage()).active);
    const initial = await state();
    for (const change of [
      undefined,
      `update models set cfg=jsonb_set(cfg,'{enabled}','false') where alias='${alias}'`,
    ]) {
      const t = await issue(),
        lock = holdCalls(change);
      const released = once(lock, 'close');
      try {
        await once(lock.stdout, 'data', { signal: AbortSignal.timeout(5000) });
        const id = randomUUID();
        const s = open(t, change ? {} : { 'X-QA-Disconnect': id });
        await waitUntil(
          async () =>
            sql(
              "select count(*) from pg_stat_activity where wait_event_type='Lock' and (query like 'insert into calls%' or query like 'select c.secret from models%')",
            ) === '1',
        );
        if (!change) {
          s.socket.terminate();
          await s.close;
          await waitUntil(async () => disconnectedRequest() === id);
        }
        lock.stdin.end('commit;\n');
        if (change) {
          assert.equal((await s.next('error')).code, 'CONFIG_CHANGED');
          sql(`update models set cfg=jsonb_set(cfg,'{enabled}','true') where alias='${alias}'`);
        }
      } finally {
        if (!lock.stdin.writableEnded) lock.stdin.end('rollback;\n');
        await released;
      }
    }
    assert.deepEqual(await state(), initial);
  }

  return { open, refuse, offer, racing };
}
