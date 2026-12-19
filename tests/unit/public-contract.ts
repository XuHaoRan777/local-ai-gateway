import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

export const api = JSON.parse(readFileSync('apps/web/public/openapi.json', 'utf8'));
const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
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
