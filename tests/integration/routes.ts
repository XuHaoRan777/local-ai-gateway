import assert from 'node:assert/strict';
import { request } from 'node:http';
import { randomUUID } from 'node:crypto';
import { api, checkResponse } from '../unit/public-contract.ts';
import { details, expected, noDetails } from './diagnostics.ts';

const base = 'http://127.0.0.1:18787';
const studio = { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' };
async function check(
  path: string,
  status: number,
  code?: string,
  headers: Record<string, string> = {},
  method = 'GET',
  body?: unknown,
) {
  const response = await fetch(base + path, {
    method,
    headers: {
      Connection: 'close',
      ...headers,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, status, method + ' ' + path);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('x-request-id') ?? '', /^[\da-f-]{36}$/);
  if (code) {
    const key = path.replace('/studio/', '/v1/').replace(/(voice-designs[/])[^/]+[/]/, '$1{id}/');
    if (method === 'POST' && (posts.includes(key) || path === '/studio/assist') &&
        !path.endsWith('/refresh')) {
      assert.deepEqual(details(response.headers), expected(status === 422 ? 'selection' : 'validation', 'not_sent'));
    } else noDetails(response.headers);
    assert(!response.headers.has('x-original-request-id'));
    assert.equal(result.code, code, path);
    assert.equal(result.requestId, response.headers.get('x-request-id'));
    assert.equal(typeof result.message, 'string');
    assert.equal(typeof result.retryable, 'boolean');
  }
  return result;
}

const extended = '/v1/models?view=capabilities';
const view = '/v1/models?view=verification';
const mark = { 'X-Verify-Capability': '1' };
const posts = Object.keys(api.paths).filter((p) => api.paths[p].post && p !== '/v1/assets');
const purposes = '/v1/models?view=purposes';
const writePurpose = '/studio/purpose-defaults';
for (const path of ['/v1/models', extended, view, purposes, '/studio/settings', writePurpose]) {
  const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    request(base + path, { method: path === writePurpose ? 'PUT' : 'GET',
      headers: { ...studio, Host: 'example.invalid' } }, resolve).on('error', reject).end();
  });
  let raw = '';
  for await (const chunk of res.setEncoding('utf8')) raw += chunk;
  assert.equal(res.statusCode, 403);
  assert.equal(JSON.parse(raw).code, 'FORBIDDEN');
  checkResponse(api.paths['/v1/models'].get, 403, 'application/json', JSON.parse(raw));
}
for (const path of posts) {
  const params = api.paths[path].post.parameters ?? [];
  const verifies = params.some((p: { $ref?: string }) => p.$ref === '#/components/parameters/VerifyCapability');
  for (const invalid of [
    { Host: 'example.invalid' },
    { 'X-Verify-Capability': ['1', '1'] },
    { 'X-Verify-Capability': '0' },
  ]) {
    if (!invalid.Host && !verifies) continue;
    const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      request(
        base + path,
        { method: 'POST', headers: { ...mark, ...invalid, 'Content-Type': 'application/json' } },
        resolve,
      )
        .on('error', reject)
        .end('{}');
    });
    let raw = '';
    for await (const part of res) raw += part;
    assert.equal(res.statusCode, invalid.Host ? 403 : 400);
    const error = JSON.parse(raw);
    assert.equal(error.code, invalid.Host ? 'FORBIDDEN' : 'INVALID');
    assert.equal(error.requestId, res.headers['x-request-id']);
    if (!path.endsWith('/refresh')) {
      assert.equal(res.headers['x-upstream-state'], 'not_sent', path);
      assert.equal(res.headers['x-duplicate-charge-risk'], 'false');
    }
    checkResponse(api.paths[path].post, res.statusCode!, 'application/json', error);
    if (!invalid.Host) assert.match(error.message, /X-Verify-Capability/);
  }
}
const health = await check('/health', 200);
const spoof = randomUUID();
const fake = {
  'X-Request-Id': spoof, 'X-Original-Request-Id': spoof, 'X-Upstream-State': 'received',
  'X-Failure-Stage': 'result', 'X-Duplicate-Charge-Risk': 'true', 'X-Retryable': 'true',
};
for (const headers of [{}, { 'X-Studio': '1' }, { 'Sec-Fetch-Site': 'same-origin' }] as Record<string, string>[]) {
  const error = await check('/studio/assist', 403, 'FORBIDDEN', { ...headers, ...fake }, 'POST', {});
  assert.notEqual(error.requestId, spoof);
}
for (const path of ['/v1/chat/completions', '/v1/realtime/sessions']) {
  for (const value of ['0', '1, 1', ['1', '1']]) {
    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) =>
      request(base + path, { method: 'POST', headers: { ...fake, 'X-Error-Details': value,
        'Content-Type': 'application/json' } }, resolve).on('error', reject)
        .end(path.includes('chat') ? '{"stream":true}' : '{}'));
    let raw = '';
    for await (const chunk of response) raw += chunk;
    assert.equal(response.statusCode, 400);
    assert.match(JSON.parse(raw).message, /X-Error-Details/);
    assert.equal(response.headers['x-upstream-state'], 'not_sent');
    assert.equal(response.headers['x-original-request-id'], undefined);
    assert(!raw.includes(spoof) && !raw.includes('ticket'));
  }
}
const rejected = await check('/v1/chat/completions', 400, 'INVALID', fake, 'POST',
  { messages: [], ['secret-field-' + spoof]: 'private-prompt' });
assert(!JSON.stringify(rejected).includes(spoof));
assert.deepEqual(health, { ok: true });
checkResponse(api.paths['/health'].get, 200, 'application/json', health);
for (const headers of [
  { 'Sec-Fetch-Site': 'cross-site' },
  { 'Sec-Fetch-Site': 'same-site' },
  { Origin: 'http://127.0.0.1:5173' },
  { Origin: 'null' },
  { Authorization: 'Bearer obsolete' },
  { 'X-Studio-Session': 'invalid' },
] as Record<string, string>[]) {
  await check(purposes, 403, 'FORBIDDEN', headers);
  await check('/studio/settings', 403, 'FORBIDDEN', { ...studio, ...headers });
  await check(writePurpose, 403, 'FORBIDDEN', { ...studio, ...headers }, 'PUT', {});
  await check(extended, 403, 'FORBIDDEN', headers);
  await check(view, 403, 'FORBIDDEN', headers);
  for (const path of posts)
    await check(path, 403, 'FORBIDDEN', { ...headers, ...mark }, 'POST', {});
  for (const path of Object.keys(api.paths).filter((p) => p.startsWith('/v1/'))) {
    const route = path.replace(/\{[^}]+\}/, randomUUID());
    const method = api.paths[path].get ? 'GET' : 'POST';
    const data = await check(
      route,
      403,
      'FORBIDDEN',
      headers,
      method,
      method === 'POST' ? {} : undefined,
    );
    checkResponse(api.paths[path][method.toLowerCase()], 403, 'application/json', data);
  }
}
for (const missing of [{}, { 'X-Studio': '1' }, { 'Sec-Fetch-Site': 'same-origin' }] as Record<string,string>[]) {
  await check('/studio/settings', 403, 'FORBIDDEN', missing);
  await check(writePurpose, 403, 'FORBIDDEN', missing, 'PUT', {});
}
await check('/v1/purpose-defaults', 404, 'NOT_FOUND', studio, 'PUT', {});
await check(purposes, 404, 'NOT_FOUND', studio, 'PUT', {});
const initial = await check(purposes, 200);
assert.equal(initial.purposes.length, 11);
assert(initial.purposes.every((p: { reason: string }) => p.reason === 'missing'));
checkResponse(api.paths['/v1/models'].get, 200, 'application/json', initial);
await check('/studio/models', 403, 'FORBIDDEN', { 'X-Studio': '1' });
await check('/studio/jobs?offset=-1', 400, 'INVALID', studio);
await check('/studio/billing?source=chat', 403, 'FORBIDDEN');
await check('/studio/billing?source=unknown', 400, 'INVALID', studio);
await check('/studio/assets/bad/content', 400, 'INVALID', {
  'Sec-Fetch-Site': 'same-origin',
});
await check('/studio/assets/bad/thumb', 403, 'FORBIDDEN');
await check('/studio/usage', 404, 'NOT_FOUND', studio);
const headers = { Authorization: 'Bearer obsolete' };
const settings = await check('/studio/settings', 200, undefined, studio);
assert(!('tokens' in settings));
await check('/studio/tokens', 404, 'NOT_FOUND', studio, 'POST', {});
await check('/studio/tokens/' + randomUUID(), 404, 'NOT_FOUND', studio, 'DELETE');
await check('/studio/settings', 403, 'FORBIDDEN', { ...studio, ...headers });
await check('/studio/billing?source=chat', 403, 'FORBIDDEN', {
  ...studio,
  ...headers,
});
for (const [path, method] of [
  ['models', 'POST'],
  ['models', 'PUT'],
  ['models/' + randomUUID(), 'DELETE'],
  ['preview', 'POST'],
  ['connect', 'POST'],
  ['image-models', 'POST'],
  ['image-models', 'PUT'],
  ['image-models/preview', 'POST'],
  ['image-models/document', 'POST'],
]) {
  await check('/studio/' + path, 403, 'FORBIDDEN', {}, method, {});
  await check('/studio/' + path, 403, 'FORBIDDEN', { ...studio, ...headers }, method, {});
}
const baseCatalog = await check('/v1/models', 200);
assert(!('realtimeTargets' in settings));
for (const name of ['alignment', 'realtime_transcripts', 'transcription', 'transcription_jobs', 'realtime_asr'])
  assert.deepEqual(await check('/v1/models?view=' + name, 200), baseCatalog);
for (const prefix of ['/v1', '/studio']) {
  const scope: Record<string, string> = prefix === '/studio' ? studio : {};
  for (const suffix of ['/audio/speech/stream', '/realtime/transcription-sessions'])
    await check(prefix + suffix, 404, 'NOT_FOUND', scope, 'POST', {});
}
await check('/v1/audio/transcription-jobs', 404, 'NOT_FOUND');
for (const suffix of ['', '/cancel'])
  await check('/v1/audio/transcription-jobs' + suffix, 404, 'NOT_FOUND', {}, 'POST', {});
await check('/studio/realtime/sessions', 400, 'INVALID', studio, 'POST',
  { model: 'missing', transcription: 'both' });
await check('/studio/audio/speech', 400, 'INVALID', studio, 'POST',
  { model: 'missing', input: 'test', alignment: { granularity: 'character' } });
const empty = await check(extended, 200);
assert.deepEqual([empty.models, empty.catalog], [[], []]);
assert.equal(empty.operations.length, 7);
for (const op of empty.operations) {
  assert.deepEqual(op, {
    operation: op.operation,
    adapted: op.operation !== 'vision',
    providerSupport: null,
    status: 'unconfigured',
  });
}
await check('/v1/models', 200, undefined, {
  Origin: base,
  'Sec-Fetch-Site': 'same-origin',
});
await check('/v1/usage', 200);
await check('/v1/assets', 400, 'INVALID', {}, 'POST', {});
await check('/v1/images/edits', 422, 'UNAVAILABLE', {}, 'POST', {
  prompt: 'edit',
  referenceAssetIds: [randomUUID()],
});
for (const [path, body] of [
  ['images/generations', { prompt: 'test' }],
  ['chat/completions', { messages: [{ role: 'user', content: 'test' }] }],
  ['audio/speech', { input: 'test' }],
  ['realtime/sessions', {}],
] as const) {
  await check('/v1/' + path, 422, 'UNAVAILABLE', {}, 'POST', body);
  await check('/v1/' + path, 400, 'INVALID', {}, 'POST', { ...body, model: 'override' });
  await check('/studio/' + path, 400, 'INVALID', studio, 'POST', body);
  await check('/studio/' + path, 422, 'UNAVAILABLE', studio, 'POST', { ...body, model: 'missing' });
}
assert.deepEqual(await check(view, 200), { ...empty, verification: [] });
assert.equal((await check('/v1/usage', 200)).calls, 0);
for (const path of ['settings', 'billing', 'tokens', 'jobs', 'no-such-route'])
  await check('/v1/' + path, 404, 'NOT_FOUND');
await check('/v1/jobs/bad', 400, 'INVALID');
console.log(
  'PASS all local routes reject cross-origin and legacy credentials, management routes stay separate',
);
