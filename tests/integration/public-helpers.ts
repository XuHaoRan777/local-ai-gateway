import assert from 'node:assert/strict';
import { details, expected, logFor, noDetails } from './diagnostics.ts';
import { randomUUID } from 'node:crypto';
import { preset } from '../../packages/contracts/index.ts';
import type { Protocol } from '../../packages/contracts/catalog.ts';
import type {
  Operation,
  VerificationCatalog,
  VerificationEntry,
} from '../../packages/contracts/operations.ts';
import { api, checkResponse, guideExample, matches } from '../unit/public-contract.ts';
import { snapshot, type SavedModel } from '../../apps/web/src/features/settings/modelConfig.ts';

export const baseURL = 'http://127.0.0.1:18787';
export const mock = 'http://127.0.0.1:19090';
export const stats = async () => (await fetch(mock + '/stats')).json();
export const key = randomUUID();

export async function studio(path: string, body?: object, method = 'POST') {
  const res = await fetch(baseURL + '/studio/' + path, {
    method,
    body: JSON.stringify(body),
    headers: {
      // 每次检查独立连接，避免跨同步子进程复用已失效的 Docker 端口连接。
      Connection: 'close',
      'Sec-Fetch-Site': 'same-origin',
      'X-Studio': '1',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  assert(res.ok, method + ' ' + path + ' ' + res.status);
  return res.json();
}
const conn = {
  enabled: true,
  primary: false,
  base: 'http://mock:9090',
  timeout: 10,
  auth: 'bearer',
  parallel: 1,
  key,
};
export const standard = { ...conn, parallel: 2, name: 'HTTP' };
export const google = { ...conn, auth: 'x-goog-api-key', name: 'HTTP Google' };
export async function model(
  alias: string,
  protocol: Protocol,
  primary = true,
  connection = standard,
  enabled = true,
) {
  const template = preset(protocol);
  if (protocol === 'OpenAI') {
    if (alias === 'alternative') template.refs.max = 1;
    template.resolution = [{ label: '2k', value: 'high' }];
    template.fields.resolution = 'quality';
  }
  const config = {
    name: alias,
    alias,
    protocol,
    upstream: alias,
    primary,
    ...(protocol === 'OpenAI' ? { editPrimary: primary } : {}),
    enabled,
    template,
    system: alias === 'writer' ? 'private-helper-instructions' : '',
    vision: alias === 'writer',
  };
  await studio('models', { model: config, connection: { ...connection, enabled } });
  return async (primary: boolean, editPrimary?: boolean) => {
    const { models } = await studio('settings', undefined, 'GET');
    const previous = snapshot(models.find((m: SavedModel) => m.alias === alias));
    const model = {
      ...previous.model,
      primary,
      ...(editPrimary === undefined ? {} : { editPrimary }),
    };
    return studio('models', { ...previous, model, previous }, 'PUT');
  };
}
export const seen = new Set<string>();
export async function request(
  path: string,
  body?: object,
  status = 200,
  idem?: string,
  verify = false,
  preflight?: 'selection' | 'validation',
) {
  const route = path
    .split('?')[0]
    .replace(/\/jobs\/[^/]+/, '/jobs/{jobId}')
    .replace(/\/assets\/[^/]+\//, '/assets/{assetId}/');
  const method = body ? 'post' : 'get';
  const op = api.paths[route][method];
  const multipart = body instanceof FormData;
  if (body && !multipart && status !== 400)
    assert(matches(op.requestBody.content['application/json'].schema, body), route);
  const res = await fetch(baseURL + path, {
    method,
    headers: {
      Connection: 'close',
      ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}),
      ...(verify ? { 'X-Verify-Capability': '1' } : {}),
      ...(idem ? { 'Idempotency-Key': idem } : {}),
    },
    body: multipart ? body : JSON.stringify(body),
  });
  assert.equal(res.status, status, path);
  const mime = res.headers.get('content-type')!.split(';')[0];
  const json = mime === 'application/json';
  const data = json ? await res.json() : Buffer.from(await res.arrayBuffer());
  checkResponse(op, status, mime, data);
  if (body && path !== '/v1/assets') {
    if (res.ok) noDetails(res.headers);
    else {
      const detail = details(res.headers);
      assert.equal(res.headers.has('x-original-request-id'), false);
      assert.equal(detail.retryable, data.retryable);
      if (status < 500) {
        const stage = status === 422 || status === 429 || data.code === 'UNAVAILABLE'
          ? 'selection' : 'validation';
        assert.deepEqual(detail, expected(preflight ?? stage, 'not_sent', data.retryable), path);
      } else {
        const row = await logFor(data.requestId);
        assert.equal(row.code, data.code, path);
        assert.deepEqual(row.diagnostic, detail, path);
        assert.equal(detail.duplicateChargeRisk, true);
      }
    }
  }
  if (res.ok) seen.add(route);
  else {
    assert.equal(data.requestId, res.headers.get('x-request-id'));
    assert.equal(data.retryable, status === 429);
    assert(!JSON.stringify(data).includes(key));
  }
  return json ? data : { mime, bytes: data, disposition: res.headers.get('content-disposition') };
}
export const images = '/v1/images/generations',
  edits = '/v1/images/edits',
  chat = '/v1/chat/completions',
  speech = '/v1/audio/speech',
  sessions = '/v1/realtime/sessions';
export const example = (path: string) => guideExample('post', path).request;
export const marked = (path: string, body: object, status = 200, idem?: string) =>
  request(path, body, status, idem, true);
export const view = '/v1/models?view=verification';
export const verifiedView = async (): Promise<VerificationCatalog> => {
  const result = await request(view);
  assert(matches(api.components.schemas.VerificationCatalog, result));
  return result;
};
export async function sampleFor(name: Operation, format?: string | null) {
  const { verification } = await verifiedView();
  const samples = verification.filter(
    (e) =>
      e.operation === name &&
      ('format' in e.conditions ? e.conditions.format === format : format === undefined),
  );
  assert.equal(samples.length, 1, name + ' ' + format);
  const item = samples[0];
  if (item.status === 'verified' || item.status === 'failed') {
    assert.equal(item.source, 'mock');
    assert.equal(new Date(item.checkedAt).toISOString(), item.checkedAt);
  }
  return item;
}
export async function expectResult(
  name: Operation,
  status: VerificationEntry['status'],
  format?: string | null,
  code?: string,
) {
  const item = await sampleFor(name, format);
  assert.equal(item.status, status, JSON.stringify(item));
  if (code) assert(item.status === 'failed' && item.code === code, JSON.stringify(item));
  return item;
}
export const usage = () => request('/v1/usage');
