import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

export const api = JSON.parse(readFileSync('apps/web/public/openapi.json', 'utf8'));
const guide = readFileSync('docs/integration/README.md', 'utf8');

// Only read examples here. QA always sends them to the isolated test port.
export function guideExample(method: string, path: string) {
  const address = '`' + method.toUpperCase() + ' http://127.0.0.1:8787' + path + '`';
  const start = guide.indexOf(address);
  assert(start >= 0, 'Missing in HTTP guide: ' + address);
  const section = guide.slice(start).split(/^## /m, 1)[0];
  const examples = Array.from(section.matchAll(/```json\r?\n([\s\S]*?)```/g), (m) => JSON.parse(m[1]));
  const request = api.paths[path.split('?')[0]][method].requestBody?.content['application/json'] ? examples.shift() : undefined;
  return { section, request, response: examples.shift() };
}

const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
// AIG-005 之前的 4.0.0 响应及其全部引用独立编译，不能被新版组件覆盖。
export const matchesLegacyModels = ajv.compile(
  JSON.parse(readFileSync('tests/fixtures/models-v4.json', 'utf8')),
);
const validators = new Map<object, ValidateFunction>();

export function responseFor(operation: any, status: string | number) {
  const response = operation.responses[status];
  assert(response, 'Undocumented HTTP ' + status);
  return response.$ref ? api.components.responses[response.$ref.split('/').at(-1)] : response;
}

export function matches(schema: object, value: unknown) {
  // Retain document-local references, compiling each schema once.
  let validate = validators.get(schema);
  if (!validate) {
    validate = ajv.compile({ ...schema, components: api.components });
    validators.set(schema, validate);
  }
  return validate(value);
}

export function checkResponse(operation: any, status: number, mime: string, value: unknown) {
  const media = responseFor(operation, status).content[mime];
  assert(media, 'Undocumented MIME ' + mime);
  if (mime === 'application/json') {
    assert(matches(media.schema, value), operation.summary + ' HTTP ' + status);
  } else {
    assert.equal(media.schema.format, 'binary');
    assert(value instanceof Uint8Array && value.byteLength > 0);
  }
}
