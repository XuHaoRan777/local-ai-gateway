import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, checkResponse } from '../unit/public-contract.ts';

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
    headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
    body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, status, method + ' ' + path);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('x-request-id') ?? '', /^[\da-f-]{36}$/);
  if (code) {
    assert.equal(result.code, code, path);
    assert.equal(result.requestId, response.headers.get('x-request-id'));
    assert.equal(typeof result.message, 'string');
    assert.equal(typeof result.retryable, 'boolean');
  }
  return result;
}

const health = await check('/health', 200);
assert.deepEqual(health, { ok: true });
checkResponse(api.paths['/health'].get, 200, 'application/json', health);
async function unauthorized(auth: Record<string, string>) {
  for (const path of Object.keys(api.paths).filter((p) => p.startsWith('/v1/'))) {
    const route = path.replace(/\{[^}]+\}/, randomUUID());
    const method = api.paths[path].get ? 'GET' : 'POST';
    const data = await check(
      route,
      401,
      'UNAUTHORIZED',
      auth,
      method,
      method === 'POST' ? {} : undefined,
    );
    checkResponse(api.paths[path][method.toLowerCase()], 401, 'application/json', data);
  }
}
await unauthorized({});
await unauthorized({ Authorization: 'Bearer invalid' });
await check('/studio/settings', 403, 'FORBIDDEN');
await check('/studio/models', 403, 'FORBIDDEN', { 'X-Studio': '1' });
await check('/studio/jobs?offset=-1', 400, 'INVALID', studio);
await check('/studio/billing?owner=studio&source=chat', 403, 'FORBIDDEN');
await check('/studio/billing?owner=studio&source=unknown', 400, 'INVALID', studio);
await check('/studio/assets/bad/content', 400, 'INVALID', { 'Sec-Fetch-Site': 'same-origin' });
await check('/studio/assets/bad/thumb', 403, 'FORBIDDEN');
await check('/studio/usage', 404, 'NOT_FOUND', studio);
await check('/v1/no-such-route', 401, 'UNAUTHORIZED');
await check('/v1/models', 403, 'FORBIDDEN', { Origin: 'https://example.invalid' });
const name = 'Routes ' + randomUUID();
const { secret } = await check('/studio/tokens', 200, undefined, studio, 'POST', {
  name,
  scopes: ['text'],
});
const headers = { Authorization: 'Bearer ' + secret };
const settings = await check('/studio/settings', 200, undefined, studio);
const token = settings.tokens.find((t: { name: string }) => t.name === name);
try {
  await check('/studio/settings', 403, 'FORBIDDEN', { ...studio, ...headers });
  await check('/studio/billing?owner=studio&source=chat', 403, 'FORBIDDEN', { ...studio, ...headers });
  for (const [path, method] of [
    ['models', 'POST'],
    ['models', 'PUT'],
    ['models/' + randomUUID(), 'DELETE'],
    ['preview', 'POST'],
    ['connect', 'POST'],
    ['image-models', 'POST'],
    ['image-models', 'PUT'],
    ['image-models/preview', 'POST'],
  ]) {
    await check('/studio/' + path, 403, 'FORBIDDEN', {}, method, {});
    await check('/studio/' + path, 403, 'FORBIDDEN', { ...studio, ...headers }, method, {});
  }
  await check('/v1/models', 403, 'FORBIDDEN', { ...headers, Origin: 'http://localhost:5173' });
  await check('/v1/models', 200, undefined, headers);
  await check('/v1/usage', 200, undefined, headers);
  await check('/v1/chat/completions', 400, 'INVALID', headers, 'POST', {});
  for (const path of ['assets', 'images/generations', 'audio/speech', 'realtime/sessions'])
    await check('/v1/' + path, 403, 'SCOPE', headers, 'POST', {});
  await check('/studio/tokens', 200, undefined, studio, 'POST', {
    id: token.id,
    scopes: ['image'],
  });
  for (const path of ['settings', 'billing', 'jobs', 'no-such-route'])
    await check('/v1/' + path, 404, 'NOT_FOUND', headers);
  await check('/v1/jobs/bad', 400, 'INVALID', headers);
  await check('/v1/assets', 400, 'INVALID', headers, 'POST', {});
  await check('/v1/chat/completions', 403, 'SCOPE', headers, 'POST', {});
  await check('/studio/tokens', 200, undefined, studio, 'POST', { id: token.id, enabled: false });
  await unauthorized(headers);
  await check('/studio/tokens', 200, undefined, studio, 'POST', { id: token.id, enabled: true });
  await check('/v1/models', 200, undefined, headers);
} finally {
  await check('/studio/tokens/' + token.id, 200, undefined, studio, 'DELETE');
}
await unauthorized(headers);
console.log(
  'PASS all 10 routes reject missing, invalid, disabled and revoked tokens, scopes and origins',
);
