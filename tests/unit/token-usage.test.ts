import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionTokens } from '../../apps/api/src/modules/realtime/live.ts';
import { tokenUnits } from '../../apps/api/src/modules/billing/billing.ts';
import { tokens } from '../../apps/web/src/features/billing/format.tsx';
import { api, guideExample, matches } from './public-contract.ts';

test('token metering keeps zero, skips missing or invalid counts and drops unrelated units', () => {
  const raw = { input: 0, output: 1, total: 6, images: 5, characters: 10, ms: 900 };
  assert.deepEqual(tokenUnits(raw), { input: 0, output: 1, total: 6 });
  for (const n of [-1, 1.5, Infinity, NaN, 1_000_000_001, undefined]) {
    assert.deepEqual(tokenUnits({ input: n, output: 7 }), { output: 7 });
  }
  assert.equal(tokens(null), '—');
  assert.equal(tokens(0), '0');
  assert.equal(tokens('9007199254740993'), '9,007,199,254,740,993');
});

test('local usage contract separates unreported counts from zero and omits money', () => {
  const { schema, example } = api.paths['/v1/usage'].get.responses[200].content['application/json'];
  assert(matches(schema, { ...example, tokens: null, outputTokens: null, inputTokens: '0' }));
  for (const value of [42, '1.5', '-1', '']) assert(!matches(schema, { ...example, tokens: value }));
  for (const key of [
    'blocked',
    'blocks',
    'currency',
    'cost',
    'held',
    'available',
    'amount',
    'excess',
    'unknown',
    'uncovered',
  ])
    assert(!matches(schema, { ...example, [key]: 0 }));
});

test('enhanced usage is a closed, explicitly selected monthly summary', () => {
  const { schema } = api.paths['/v1/usage'].get.responses[200].content['application/json'];
  const { response } = guideExample('get', '/v1/usage?view=metrics');
  assert(matches(schema, response));
  for (const field of ['owner', 'projectId', 'vendor', 'alias', 'logs', 'amount', 'groups', 'projects', 'blocked', 'blocks'])
    assert(!matches(schema, { ...response, [field]: 'hidden' }));
  assert(!matches(schema, { ...response, metrics: {} }));
  assert(!matches(schema, { ...response, successRate: 1.1 }));
});

test('a voice session adds turn totals without pairing unrelated fragments', () => {
  const turn = sessionTokens(undefined, { input: 0, output: 5 });
  assert.deepEqual(turn, { input: 0, output: 5, total: 5 });
  assert.deepEqual(sessionTokens(turn, { total: 8 }), { total: 13 });
  assert.deepEqual(sessionTokens(turn, {}), {});
  assert.deepEqual(sessionTokens({ input: 3 }, { output: 7 }), {});
});
