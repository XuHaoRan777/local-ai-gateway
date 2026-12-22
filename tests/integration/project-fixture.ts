import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { api } from '../unit/public-contract.ts';
import { holdCalls, sql } from './legacy-fixture.ts';
import { baseURL, stats } from './public-helpers.ts';
import type { Project } from '../../packages/contracts/projects.ts';
import { waitUntil } from './vision.ts';

export const qa = process.env.COMPOSE_PROJECT_NAME ?? '';
assert.match(qa, /^codexu-ai-gateway-qa-[a-f0-9]{12}$/);
const compose = ['compose', '-p', qa, '-f', 'tests/compose.yaml'];
export function admissionFixture(
  mode: 'design-read' | 'before' | 'after' | 'commit' | 'rollback' | 'settle' | 'unsettled' | 'delete-commit' | 'delete-inflight' | 'delete-rollback' | 'delete-settle' | 'follower' | 'failed' | 'reset',
) {
  return execFileSync('docker', [...compose, 'exec', '-T', 'app', 'node', '-e',
    "const fs=require('fs'),p='/tmp/qa-admission';process.stdout.write(fs.readFileSync(p));fs.writeFileSync(p,process.argv[1])",
    mode], { stdio: 'pipe', encoding: 'utf8' });
}
export const code = (action: string) =>
  execFileSync(
    'docker',
    [...compose, 'exec', '-T', 'app', 'node', 'dist/studio-access.mjs', action],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
export function expire() {
  execFileSync(
    'docker',
    [...compose, 'exec', '-T', 'app', 'node', '-e', "process.kill(1, 'SIGUSR2')"],
    { stdio: 'pipe' },
  );
}
export async function restart() {
  execFileSync('docker', [...compose, 'restart', '-t', '0', 'app'], {
    stdio: 'pipe',
  });
  for (let i = 0; i < 60; i++) {
    if (
      await fetch(baseURL + '/health').then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await wait(250);
  }
  assert.fail('QA restart');
}

export type Headers = Record<string, string>;
export const page: Headers = {
  'X-Studio': '1',
  'Sec-Fetch-Site': 'same-origin',
};
export const admin = (session: string): Headers => ({
  ...page,
  'X-Studio-Session': session,
});
export const bearer = (token: string): Headers => ({
  Authorization: 'Bearer ' + token,
});

export async function send(
  path: string,
  status: number | number[],
  headers: Headers = {},
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
) {
  const multi = body instanceof FormData ? new Response(body) : undefined;
  const res = await fetch(baseURL + path, {
    method,
    headers: {
      ...headers,
      Connection: 'close',
      ...(body !== undefined && {
        'Content-Type': multi?.headers.get('content-type') ?? 'application/json',
      }),
    },
    body: multi
      ? await multi.arrayBuffer()
      : typeof body === 'string'
        ? body
        : JSON.stringify(body),
    redirect: 'error',
  });
  const data = res.headers.get('content-type')?.includes('application/json')
    ? await res.json()
    : Buffer.from(await res.arrayBuffer());
  assert(
    [status].flat().includes(res.status),
    [method, path.split('?')[0], res.status, data?.code, 'expected', status].join(' '),
  );
  if (!res.ok) {
    assert(!res.headers.has('x-original-request-id'));
    assert(!/aig[pcs]_[\w-]{43}|token_digest|targetRef|confirmationRef/.test(JSON.stringify(data)));
    assert(!data.ticket);
    if (res.status === 403) assert.equal(data.code, 'FORBIDDEN');
  }
  return data;
}
export const accessPath = '/studio/access';
export async function pair(
  action: string,
  value = code(action),
  identity = page,
  status: number | number[] = 200,
) {
  return send(accessPath, status, identity, { action, code: value });
}
export const path = '/studio/projects';
export const idPath = (p: Project) => path + '/' + p.id;
export const change = (user: Headers, p: Project, enabled: boolean, name = p.name, status = 200) =>
  send(idPath(p), status, user, { enabled, name, revision: p.revision }, 'PUT');
export const issue = (user: Headers, p: Project, status: number | number[] = 201) =>
  send(idPath(p) + '/token', status, user, { revision: p.revision });
export const revoke = (user: Headers, p: Project, status = 200) =>
  send(idPath(p) + '/token', status, user, { revision: p.revision }, 'DELETE');
export const list = async (user: Headers): Promise<Project[]> =>
  (await send(path, 200, user)).projects;
export const snapshot = async () => [
  await stats(),
  sql(
    'select (select count(*) from assets),(select count(*) from jobs),(select count(*) from calls),(select count(*) from projects)',
  ),
];

export async function duplicates(route: string, name: string, value: string, other: Headers = {}) {
  const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) =>
    request(baseURL + route, { headers: { ...other, [name]: [value, value] } }, resolve)
      .on('error', reject)
      .end(),
  );
  assert.equal(res.statusCode, 403);
  res.resume();
}

export async function forbiddenPublic(headers: Headers) {
  for (const [route, verbs] of Object.entries(api.paths)) {
    if (route === '/health') continue;
    for (const verb of Object.keys(verbs as object))
      await send(
        route.replace(/\{[^}]+\}/, randomUUID()),
        403,
        headers,
        verb === 'get' ? undefined : '{',
        verb,
      );
  }
}
export async function forbiddenStudio(headers: Headers) {
  const id = randomUUID();
  const cases = {
    GET: [
      'voice-designs', 'voice-designs/' + id,
      'settings',
      'billing',
      'models',
      'voices',
      'jobs',
      'jobs/' + id,
      'assets/' + id + '/thumb',
      'assets/' + id + '/content?download=1',
      'capability-tests',
      'capability-tests/' + id,
      'projects',
      'projects/' + id + '/purpose-defaults',
    ],
    POST: [
      'voice-designs', 'voice-designs/' + id + '/refresh', 'voice-designs/' + id + '/speech',
      'connect',
      'assist',
      'preview',
      'models',
      'image-models',
      'image-models/preview',
      'image-models/document',
      'assets',
      'images/generations',
      'chat/completions',
      'audio/speech',
      'audio/speech/stream',
      'audio/transcriptions',
      'audio/transcriptions/test',
      'realtime/sessions',
      'realtime/transcription-sessions',
      'capability-tests',
      'capability-tests/' + id + '/items/0',
      'projects',
      'projects/' + id + '/token',
    ],
    PUT: ['models', 'image-models', 'purpose-defaults', 'projects/' + id, 'projects/' + id + '/purpose-defaults'],
    DELETE: ['voice-designs/' + id, 'assets/' + id, 'models/name', 'capability-tests/' + id, 'projects/' + id + '/token'],
  };
  for (const [method, paths] of Object.entries(cases))
    for (const p of paths)
      await send('/studio/' + p, 403, headers, method === 'GET' ? undefined : {}, method);
}

// 在真正的 SQL 等待点改变授权，释放后不能写入旧请求。
export async function blocked<T>(
  table: 'calls' | 'assets' | 'models' | 'voice_designs',
  start: () => Promise<T>,
  whileWaiting: () => Promise<void>,
) {
  const lock = holdCalls('lock ' + table + (table === 'voice_designs' ? ' in exclusive mode' : ' in share mode'));
  const closed = once(lock, 'close');
  let pending: Promise<T>;
  try {
    await once(lock.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    pending = start();
    pending.catch(() => {});
    await waitUntil(
      async () =>
        Number(
          sql(
            "select count(*) from pg_stat_activity where application_name='codexu-ai-gateway' and wait_event_type='Lock'",
          ),
        ) > 0,
    );
    await whileWaiting();
  } finally {
    lock.stdin.end('rollback;\n');
    await closed;
  }
  return pending!;
}
