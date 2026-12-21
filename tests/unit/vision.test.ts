import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { apiInputs, chatInput, model, preset } from '../../packages/contracts/index.ts';
import { operations } from '../../apps/api/src/modules/models/operations.ts';
import { api, matches } from './public-contract.ts';

const image = { type: 'image_asset', assetId: randomUUID() };
const text = (text: string) => ({ type: 'text', text });
const user = (content: unknown) => ({ role: 'user', content });
const sample = (content: unknown) => ({ messages: [user(content)] });
const valid = (body: object) => apiInputs.text.safeParse(body).success;

test('only public user blocks, strict fields and cumulative UTF-16 limits', () => {
  for (const content of [[image], [image, text('x'), image], [text('https://example.com')]]) {
    assert(valid(sample(content)));
    assert(matches(api.components.schemas.ChatInput, sample(content)));
    assert(!chatInput.safeParse({ ...sample(content), model: 'writer' }).success);
  }
  for (const block of [
    text(' '),
    { ...image, assetId: 'bad' },
    { ...image, owner: 'local' },
    { type: 'image_url', image_url: 'https://example.com' },
    { type: 'text', text: 'ok', file: 'x' },
    ...['https://example.com', 'data:image/png;base64,AA==', '/images/file'].map((assetId) => ({
      ...image,
      assetId,
    })),
  ]) {
    assert(!valid(sample([block])));
    assert(!matches(api.components.schemas.ChatInput, sample([block])));
  }
  const full = text('😀'.repeat(24000));
  const first = user([full, image]);
  assert(valid({ messages: [first, first] }));
  for (const body of [
    sample([]),
    sample([full, text('a')]),
    { messages: [first, first, user('b')] },
    { messages: [user('a'), { role: 'system', content: 'b' }, first] },
    { messages: [first, { role: 'assistant', content: 'a' }] },
    ...['system', 'assistant', 'tool'].map((role) => ({
      messages: [{ role, content: [image] }, first],
    })),
    { ...sample([image]), stream: true },
    { ...sample([image]), model: 'writer' },
  ])
    assert(!valid(body));
});

test('new view matches exact upstream protocol, switch and unique enabled default', () => {
  const cfg = model.parse({
    name: 'sample',
    enabled: true,
    primary: true,
    alias: 'gpt-6.3-astra',
    protocol: 'Chat Completions',
    upstream: 'gpt-6.3-astra',
    vision: true,
    connection: randomUUID(),
    system: '',
    template: preset('Chat Completions'),
  });
  const row = { cfg, connected: true, base: 'https://example.com' };
  const vision = (rows: (typeof row)[]) =>
    operations(rows, true).find((op) => op.operation === 'vision')!;
  assert.equal(vision([]).status, 'unconfigured');
  assert.equal(vision([row, row]).status, 'unsupported');
  assert.equal(vision([{ ...row, connected: false }]).status, 'disabled');
  assert.equal(vision([row]).status, 'callable');
  for (const change of [
    { vision: false },
    { upstream: 'gpt-6.3-astra-next' },
    { protocol: 'Gemini Text' as const },
  ]) {
    const rows = [{ ...row, cfg: { ...cfg, ...change } }];
    assert.equal(vision(rows).status, 'unsupported');
    assert.equal(operations(rows, true).find((op) => op.operation === 'chat')?.status, 'callable');
  }
});
