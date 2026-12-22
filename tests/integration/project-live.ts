import assert from 'node:assert/strict';
import { once, on } from 'node:events';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import WebSocket from 'ws';
import { sql } from './legacy-fixture.ts';
import { waitUntil } from './vision.ts';
import { consumer } from '../sdk-consumer.ts';
import { baseURL, stats } from './public-helpers.ts';
import { admin, pair, send, type Headers, accessPath, snapshot } from './project-fixture.ts';
import { manifest, pick, path } from './test-batches.ts';

type Ticket = { ticket: string; path: string };
const origin = { Origin: baseURL };
export const chatTicket = '/v1/realtime/sessions';
export const asrTicket = '/v1/realtime/transcription-sessions';
export const ticket = (headers: Headers, kind = 0): Promise<Ticket> =>
  send(
    kind === 2 ? asrTicket : chatTicket,
    201,
    headers,
    kind === 1 ? { transcription: 'both' } : {},
  );
function connect(t: Ticket, headers: Headers, path = t.path) {
  return new WebSocket(
    baseURL.replace('http:', 'ws:') + path,
    ['gateway.v1', 'ticket.' + t.ticket],
    { headers, followRedirects: false, agent: false },
  );
}
export async function refuse(t: Ticket, headers: Headers = {}, path = t.path) {
  const socket = connect(t, headers, path);
  socket.on('error', () => {});
  const [, r] = await once(socket, 'unexpected-response', {
    signal: AbortSignal.timeout(4000),
  });
  assert.equal(r.statusCode, 403);
  assert(!r.headers['x-original-request-id']);
  r.resume();
  socket.terminate();
}
export function open(t: Ticket, headers: Headers) {
  const socket = connect(t, headers);
  const stream = on(socket, 'message', {
    signal: AbortSignal.timeout(40000),
    close: ['close'],
  });
  const closed = once(socket, 'close');
  const next = async () => {
    const { value } = await stream.next();
    assert(value, 'unexpected realtime close');
    return value[1] ? 'audio' : JSON.parse(value[0].toString()).type;
  };
  const say = () => {
    socket.send('{"type":"start"}');
    socket.send(Buffer.alloc(6400, 8));
    socket.send('{"type":"commit"}');
  };
  return { socket, closed, next, say };
}

export async function projectLive(
  a: Headers,
  b: Headers,
  adminHeaders: Headers,
  rename: () => Promise<void>,
  pause: () => Promise<void>,
  restore: () => Promise<void>,
) {
  const unused = await Promise.all([0, 1, 2].map((k) => ticket(a, k)));
  const before = await snapshot();
  for (const t of unused) {
    for (const headers of [
      {},
      b,
      adminHeaders,
      { ...a, ...adminHeaders },
      { ...a, Origin: 'null' },
      { ...a, 'X-Studio': '1' },
    ])
      await refuse(t, headers);
    await refuse(
      t,
      a,
      t.path.endsWith('transcription') ? '/v1/realtime' : '/v1/realtime/transcription',
    );
    await refuse(t, origin, t.path.replace('/v1/', '/studio/'));
  }
  assert.deepEqual(await snapshot(), before);
  const requests: string[] = [];
  const live = await Promise.all(
    [0, 1, 2].map(async (k) => {
      const r = await fetch(baseURL + (k === 2 ? asrTicket : chatTicket), {
        method: 'POST',
        headers: { ...a, 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify(k === 1 ? { transcription: 'both' } : {}),
        redirect: 'error',
      });
      assert.equal(r.status, 201);
      const requestId = r.headers.get('x-request-id')!;
      assert.match(requestId, /^[a-f0-9-]{36}$/);
      requests[k] = requestId;
      const value = await r.json();
      const s = open(value, a);
      assert.equal(await s.next(), 'ready');
      await refuse(value, a);
      return s;
    }),
  );
  const other = open(await ticket(b), b);
  assert.equal(await other.next(), 'ready');
  await rename();
  for (const s of live) {
    s.say();
    while ((await s.next()) !== 'done') {
      /* caption or audio */
    }
  }
  await pause();
  for (const s of live) {
    assert.equal(await s.next(), 'error');
    assert.equal((await s.closed)[0], 1011);
  }
  await restore();
  await waitUntil(async () => !(await send('/v1/usage', 200, a)).active);
  for (const [i, id] of requests.entries()) {
    assert.equal(
      sql(`select status,code,units->>'total' from calls where request='${id}'`),
      'failed|CANCELLED|' + (i === 2 ? 6 : 11),
    );
  }
  const after = await stats();
  for (const t of unused) await refuse(t, a);
  assert.deepEqual(await stats(), after);
  other.say();
  while ((await other.next()) !== 'done') {
    /* other project remains live */
  }
  other.socket.send('{"type":"close"}');
  await other.closed;
  const race = await ticket(a, 2);
  const contenders = await Promise.all(
    [1, 2].map(
      () =>
        new Promise<number>((resolve) => {
          const socket = connect(race, a);
          socket.on('error', () => {});
          socket.once('unexpected-response', (_, r) => {
            r.resume();
            socket.terminate();
            resolve(r.statusCode!);
          });
          socket.once('message', (data) => {
            assert.equal(JSON.parse(data.toString()).type, 'ready');
            socket.close();
            resolve(101);
          });
        }),
    ),
  );
  assert.deepEqual(contenders.sort(), [101, 403]);
}

export async function studioLive(user: Headers, a: Headers) {
  const second = admin((await pair('unlock')).session);
  const settings = await send('/studio/settings', 200, second);
  const preview = await send(path, 200, second);
  const chat = pick(preview, 'chat', 'project-chat');
  const body = manifest(preview, [chat]);
  await send(path, 409, user, body);
  const batch = await send(path, 201, second, body);
  const batchUrl = path + '/' + batch.batchId;
  await send(batchUrl, 404, user);
  await send(batchUrl, 404, user, undefined, 'DELETE');
  await send(batchUrl + '/items/0', 404, { ...user, 'X-Studio-Target': chat.targetRef! }, {});
  const ran = await send(
    batchUrl + '/items/0',
    200,
    { ...second, 'X-Studio-Target': chat.targetRef! },
    {},
  );
  assert.equal(ran.items[0].status, 'passed');
  const fresh = await send(path, 200, second);
  const sample = pick(fresh, 'realtime_asr', 'project-asr');
  const liveBatch = await send(path, 201, second, manifest(fresh, [sample]));
  const run = await send(
    path + '/' + liveBatch.batchId + '/items/0',
    200,
    { ...second, 'X-Studio-Target': sample.targetRef! },
    {},
  );
  assert.equal(run.ticket.path, '/studio/realtime/transcription');
  await refuse(run.ticket, a, '/v1/realtime/transcription');
  const stale = await send(path, 200, second);
  const staleManifest = manifest(stale, [pick(stale, 'chat', 'project-chat')]);
  const prepare = async (asr: boolean) => {
    const model = asr ? 'project-asr' : 'project-live';
    const ref = settings.realtimeTargets.find(
      (v: { alias: string }) => v.alias === model,
    ).targetRef;
    const url = (asr ? asrTicket : chatTicket).replace('/v1/', '/studio/');
    const input = asr ? { model } : { model, transcription: 'both', voice: 'Theo Calm' };
    await send(url, 409, { ...user, 'X-Studio-Target': ref }, input);
    return send(url, 201, { ...second, 'X-Studio-Target': ref }, input);
  };
  const unused = await prepare(false);
  const clients = [];
  for (const asr of [false, true]) {
    const t = await prepare(asr);
    assert.equal(t.path, '/studio/realtime' + (asr ? '/transcription' : ''));
    await refuse(t, {});
    await refuse(t, { ...origin, ...a });
    await refuse(t, a, t.path.replace('/studio/', '/v1/'));
    const s = open(t, origin);
    assert.equal(await s.next(), 'ready');
    await refuse(t, origin);
    clients.push(s);
  }
  const normal = await send('/studio/realtime/sessions', 201, second, {
    model: 'project-live',
    voice: 'Theo Calm',
  });
  assert.equal(normal.path, '/studio/realtime');
  await send(accessPath, 200, second, undefined, 'DELETE');
  for (const s of clients) await s.closed;
  await refuse(unused, origin);
  await refuse(normal, origin);
  await refuse(run.ticket, origin);
  await send(batchUrl, 403, second);
  await send(path, 409, user, staleManifest);
}

export function examples(token: string, wav: Uint8Array) {
  const { cwd, dispose } = consumer();
  try {
    const file = join(cwd, 'sample.pcm');
    writeFileSync(file, wav);
    for (const kind of ['direct', 'sdk'])
      for (const action of ['purposes', 'usage', 'metrics', 'live', 'asr']) {
        const args = [
          'examples/' + kind + '.ts',
          baseURL,
          action,
          ...(action === 'asr' ? [file] : []),
          '--project',
        ];
        const output = execFileSync(process.execPath, args, {
          cwd,
          input: token,
          encoding: 'utf8',
          timeout: 25000,
          stdio: 'pipe',
        });
        assert(!output.includes(token));
      }
  } finally {
    dispose();
  }
}
