import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { GatewayError } from '../../packages/sdk/index.ts';
import type { Project } from '../../packages/contracts/projects.ts';
import { sql } from './legacy-fixture.ts';
import { chat, stats, view } from './public-helpers.ts';
import { waitUntil } from './vision.ts';
import {
  admin,
  bearer,
  blocked,
  change,
  idPath,
  issue,
  list,
  pair,
  path,
  revoke,
  send,
  snapshot,
  type Headers,
} from './project-fixture.ts';
import { body, image, sdk } from './project-resources.ts';

const usage = '/v1/usage';

// 旧项目、同名新项目和原始历史在当轮 QA 库同时存在，随 QA 栈清理。
export function legacy() {
  const id = randomUUID(),
    asset = randomUUID(),
    job = randomUUID();
  const token = 'aigp_' + randomBytes(32).toString('base64url');
  const digest = createHash('sha256').update(token).digest('hex');
  sql(`begin;
    insert into tokens(id,name,digest) values('${id}','同名','${digest}');
    insert into assets(id,owner,path,mime,bytes) values('${asset}','${id}','qa-retired','image/png',42);
    insert into jobs(id,owner,hash,idem,params,model,conn,refs,status,ended)
      values('${job}','${id}','old','legacy','{}','{}','{}',array['${asset}'::uuid],'failed',now());
    insert into calls(request,job,owner,project,vendor,connection,alias,upstream,kind,source,
      started,month,ended,status,code,units)
      values(gen_random_uuid(),'${job}','${id}','同名','old','old','old','old','image','image',
        now(),to_char(now() at time zone 'Asia/Shanghai','YYYY-MM'),now(),'failed','RESULT','{"total":91}');
    commit;`);
  return async (user: Headers, p: Project, h: Headers) => {
    const prior = await snapshot();
    assert(!(await list(user)).some((row) => row.id === id));
    await send(path, 400, user, { name: '同名', id });
    await change(user, { ...p, id }, true, '同名', 404);
    await issue(user, { ...p, id }, 404);
    await send(usage, 403, bearer(token));
    await send('/v1/jobs/' + job, 404, h);
    await send('/v1/assets/' + asset + '/content', 404, h);
    await send('/v1/assets/' + asset + '/thumb', 404, h);
    assert.deepEqual(await snapshot(), prior);
  };
}

export async function competingWrites(user: Headers) {
  const project: Project = await send(path, 201, user, { name: '并发变更' });
  const current = await issue(user, project);
  const creds = bearer(current.token);
  const prior = await snapshot();
  const [off, revoked] = await Promise.all([
    send(
      idPath(current),
      [200, 409],
      user,
      { name: project.name, revision: current.revision, enabled: false },
      'PUT',
    ),
    send(idPath(current) + '/token', [200, 409], user, { revision: current.revision }, 'DELETE'),
  ]);
  assert.equal([off, revoked].filter((v) => v.code === 'CONFLICT').length, 1);
  let row = (await list(user)).find((p) => p.id === project.id)!;
  await send(usage, 403, creds);
  if (row.hasToken) {
    assert(!row.enabled);
    row = await revoke(user, row);
    row = await change(user, row, true);
  } else assert(row.enabled);
  const issued = await issue(user, row);
  const old = bearer(issued.token);
  await blocked(
    'calls',
    () => send(chat, 403, old, body()),
    async () => {
      const next = await issue(user, await revoke(user, issued));
      await send(usage, 403, old);
      await send(usage, 200, bearer(next.token));
    },
  );
  assert.deepEqual(await snapshot(), prior);
}

export async function formIdentity(h: Headers, token: string) {
  const upload = await image();
  const before = await snapshot();
  for (const first of [true, false]) {
    const form = new FormData();
    if (first) form.set('file', upload);
    form.set('projectToken', token);
    if (!first) form.set('file', upload);
    await send('/v1/assets', 403, h, form);
  }
  assert.deepEqual(await snapshot(), before);
}

const mark = { 'X-Verify-Capability': '1' };
export async function localSample() {
  await send(chat, 200, mark, body('local-sample'));
  return sample({});
}
async function sample(h: Headers) {
  return (await send(view, 200, h)).verification.find(
    (s: { operation: string }) => s.operation === 'chat',
  );
}
export async function lateSample(user: Headers, a: Headers, b: Headers, local: unknown) {
  const studio = async () =>
    (await send('/studio/settings', 200, user)).purposeDefaults.find(
      (s: { purpose: string }) => s.purpose === 'chat',
    ).verification;
  const history = await studio();
  assert(Array.isArray(history));
  const start = (await stats())[chat];
  const later = send(chat, 200, { ...a, ...mark }, body('vision-delay'));
  await waitUntil(async () => (await stats())[chat] === start + 1);
  await send(chat, 502, { ...b, ...mark }, body('vision-reject'));
  const failed = await sample(b);
  assert.equal(failed.status, 'failed');
  await later;
  assert.equal((await sample(a)).status, 'verified');
  assert.deepEqual(await sample(b), failed);
  assert.deepEqual(await studio(), history);
  const form = new FormData();
  form.set('file', await image());
  const quiet = await snapshot();
  await blocked(
    'assets',
    () => send('/v1/assets', 403, a, form),
    () => pair('disable', undefined, user),
  );
  assert.deepEqual(await snapshot(), quiet);
  assert.deepEqual(await sample({}), local);
  await send(view, 403, a);
  return admin((await pair('enable')).session);
}

export async function interruptedAsr(token: string) {
  const client = sdk(token);
  const ticket = await client.asrTicket({}, { errorDetails: true });
  let ready = false,
    complete = false;
  const check = assert.rejects(
    client.connectAsr(ticket.data, (event, write) => {
      if (event.type === 'ready') {
        ready = true;
        write('start');
        write(Buffer.alloc(6400, 9));
      }
      if (event.type === 'done') complete = true;
    }),
    (e) =>
      e instanceof GatewayError &&
      e.kind === 'realtime' &&
      e.details.code === 'CANCELLED' &&
      e.details.closeCode === 1011 &&
      e.details.requestId === ticket.xRequestId,
  );
  check.catch(() => {});
  await waitUntil(async () => ready);
  return async () => {
    await check;
    assert(!complete);
    assert.match(ticket.xRequestId!, /^[a-f0-9-]{36}$/);
    assert.equal(
      sql(`select status,code from calls where request='${ticket.xRequestId}'`),
      'failed|CANCELLED',
    );
  };
}
