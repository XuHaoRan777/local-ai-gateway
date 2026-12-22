import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { model, preset } from '../../packages/contracts/index.ts';
import { specials } from '../../packages/contracts/purposes.ts';
import {
  PurposeViews,
  type CatalogRow,
} from '../../apps/api/src/modules/models/purpose-catalog.ts';
import { capture, forget, invalidate } from '../../apps/api/src/modules/models/verification.ts';
import { api, matches } from './public-contract.ts';

function textRow(alias: string, primary: boolean): CatalogRow {
  const cfg = model.parse({
    alias,
    primary,
    enabled: true,
    name: '内部名称',
    connection: randomUUID(),
    vision: true,
    system: '',
    protocol: 'Chat Completions',
    upstream: 'gpt-6.3-astra',
    template: preset('Chat Completions'),
  });
  return {
    cfg,
    auth: 'bearer',
    keyed: true,
    connected: true,
    shared: false,
    timeout: 30,
    base: 'https://example.invalid',
  };
}

test('purpose metadata separates absent, conflicting, disabled, unsupported and explicit off', () => {
  const a = textRow('alpha', true),
    b = textRow('bravo', true);
  const views = new PurposeViews(
    [a, b],
    new Map([
      ['structured', 'alpha'],
      ['chat_stream', null],
    ]),
  );
  assert.equal(views.entry('chat').reason, 'conflict');
  assert.equal(views.entry('vision').reason, 'conflict');
  assert.equal(views.entry('structured').reason, 'selected');
  assert.equal(views.entry('chat_stream').reason, 'off');
  assert.equal(views.entry('transcription_job').reason, 'missing');
  assert(matches(api.components.schemas.PurposeCatalog, views.catalog()));
  a.connected = false;
  assert.equal(views.entry('structured').reason, 'connection_disabled');
  a.cfg.enabled = false;
  assert.equal(views.entry('structured').reason, 'model_disabled');
  const hidden = views.catalog();
  assert(!JSON.stringify(hidden).includes('alpha'));
  const unavailable = hidden.purposes[0];
  for (const extra of [{ alias: 'alpha' }, { limits: {} }, { verification: [] }, { voices: [] }])
    assert(!matches(api.components.schemas.PurposeEntry, { ...unavailable, ...extra }));
  const legacy = new PurposeViews([b], new Map());
  assert(specials.every((p) => legacy.entry(p).source === 'inherited'));
  b.cfg.vision = false;
  const assigned = new PurposeViews([b], new Map([['vision', 'bravo']]));
  assert.equal(assigned.entry('vision').reason, 'unsupported');
  assert.deepEqual(
    assigned.operations(true).find((op) => op.operation === 'vision'),
    { operation: 'vision', adapted: true, providerSupport: null, status: 'unsupported' },
  );
  assert(
    matches(api.components.schemas.MultimodalCatalog, {
      catalog: [],
      models: [],
      operations: assigned.operations(true),
      verification: [],
    }),
  );
});

test('a dedicated JSON target and inherited images have separate verification generations', () => {
  const a = textRow('multi', true);
  const views = new PurposeViews([a], new Map([['structured', 'multi']]));
  const json = { operation: 'chat', conditions: { format: 'json_schema' } } as const;
  const vision = {
    operation: 'vision',
    conditions: { format: 'json_schema', imageCount: 1 },
  } as const;
  const sample = (purpose: 'structured' | 'vision') => {
    const p = views.entry(purpose);
    assert(p.status === 'callable');
    return p.verification.find(
      (v) => 'format' in v.conditions && v.conditions.format === 'json_schema',
    )!.status;
  };
  capture('multi', false, 'structured')(json)();
  capture('multi', false, 'vision')(vision)();
  invalidate('multi', 'primary', views.bindings);
  assert.equal(sample('structured'), 'verified');
  assert.equal(sample('vision'), 'stale');
  const late = capture('multi', false, 'structured')(json);
  invalidate('multi', 'structured');
  late();
  assert.equal(sample('structured'), 'stale');
  forget('multi');
  assert.equal(sample('structured'), 'unverified');
});

test('project overlays keep unadapted views closed and resolve each inherited purpose globally', () => {
  const a = textRow('global', true), b = textRow('mine', false);
  const views = new PurposeViews([a, b], new Map([['structured', null]]),
    new Map([['chat', null], ['vision', 'mine'], ['structured', 'mine']]));
  const old = () => views.operations().find(op => op.operation === 'vision');
  assert.equal(views.entry('chat').reason, 'off');
  assert.equal(views.entry('structured').reason, 'selected');
  assert.equal(views.entry('chat_stream').source, 'inherited');
  assert.equal(views.operations('conversation').find(op => op.operation === 'chat_stream')?.alias, 'global');
  a.connected = false;
  assert.equal(views.entry('chat_stream').reason, 'connection_disabled');
  assert.deepEqual(old(), { operation: 'vision', status: 'unsupported', adapted: false, providerSupport: null });
  assert.equal(views.entry('vision').reason, 'selected');
  a.cfg.primary = false;
  assert.equal(views.entry('chat_stream').reason, 'missing');
  assert.equal(views.entry('vision').reason, 'selected');
  b.connected = false;
  assert.equal(views.entry('vision').reason, 'connection_disabled');
  assert.equal(old()?.status, 'disabled');
  b.connected = true;
  b.cfg.primary = a.cfg.primary = true;
  assert.equal(views.entry('chat_stream').reason, 'conflict');
  assert.deepEqual(views.defaults(), []);
  assert.equal(views.entry('vision').reason, 'selected');
});
