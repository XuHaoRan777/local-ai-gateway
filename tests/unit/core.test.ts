import { test } from 'node:test';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { preset, template, model, connection } from '../../packages/contracts/index.ts';
import { get, normalize, plan, assistant } from '../../packages/ai-core/src/index.ts';
import { run } from '../../examples/core.ts';
import { target } from '../../apps/api/src/common/http.ts';
const defaults = { enabled: true, primary: true, name: 'Example' };
const c = connection.parse({
  ...defaults,
  base: 'https://example.com',
  timeout: 100,
  parallel: 1,
  auth: 'bearer',
});
const m = model.parse({
  ...defaults,
  alias: 'example',
  connection: randomUUID(),
  upstream: 'vendor',
  protocol: 'Gemini',
  system: 'system',
  vision: true,
  template: preset('Gemini'),
});
const v = { model: 'example', prompt: ' example ', referenceAssetIds: [] };
const photos = ['AA==', 'BB=='].map((data) => ({ mime: 'image/png', data }));
test('portable core and ordered inline references', async () => {
  const r = await run(
    c,
    m,
    { ...v, referenceAssetIds: [randomUUID(), randomUUID()] },
    {
      credential: async () => 'temporary',
      read: async () => photos.shift()!,
      send: async (req) => {
        assert.deepEqual(get(req.body, 'contents[0].parts[].inlineData.data'), ['AA==', 'BB==']);
        assert.equal(req.body.contents[0].parts[0].text, v.prompt);
        assert.equal(req.body.generationConfig.imageConfig, undefined);
        return { candidates: [{ content: { parts: [{ inlineData: { data: 'foo' } }] } }] };
      },
    },
  );
  assert.deepEqual(r, { images: ['foo'], usage: {} });
});
test('label, false, zero, explicit null and fixed fields', () => {
  const t = m.template;
  const custom = {
    ...m,
    template: {
      ...t,
      fixed: { 'a.b[1]': false },
      aspectRatio: [{ label: 'off', value: false }],
      resolution: [{ label: 'zero', value: 0 }],
    },
  };
  const req = plan(c, custom, '', normalize(custom, v));
  assert.deepEqual(req.body.generationConfig.imageConfig, { aspectRatio: false, imageSize: 0 });
  assert.equal(req.body.a.b[1], false);
  assert.throws(() => normalize(m, { ...v, count: 3 }));
  assert.throws(() => normalize(m, { ...v, resolution: '8k' }));
  assert.throws(() => normalize(m, { ...v, operation: 'edit' }));
});
test('template and endpoint boundaries', () => {
  for (const bad of ['constructor.prototype.x', '__proto__.x', 'a[999999]', 'a.b()'])
    assert(!template.safeParse({ ...m.template, images: [bad] }).success);
  for (const url of [
    'http://mock:9090',
    'https://localhost',
    'https://127.0.0.1',
    'https://[::1]',
    'file:///foo',
    'https://169.254.169.254',
    'https://user:pass@example.org',
  ])
    assert.throws(() => target(url));
  assert.throws(() =>
    plan(c, { ...m, template: { ...m.template, headers: { Authorization: 'plain' } } }, ''),
  );
  const custom = { ...m, template: preset('configurable-http') };
  assert.equal(
    plan({ ...c, base: 'https://example.com/complete' }, custom, '').url,
    'https://example.com/complete',
  );
});
test('assistant content dialects', () => {
  const ref = [{ data: 'YQ==', mime: 'image/png' }];
  const chat = assistant(c, { ...m, protocol: 'Chat Completions' }, '', 'prompt', ref);
  assert.equal(chat.body.messages[1].content[0].image_url.url, 'data:image/png;base64,YQ==');
  const claude = assistant(c, { ...m, protocol: 'Anthropic Messages' }, '', 'prompt', ref);
  assert.equal(claude.body.messages[0].content[0].source.data, 'YQ==');
  assert.throws(() => assistant(c, { ...m, vision: false }, '', 'prompt', ref));
});

test('core bundles without an application, a database driver or repository aliases', async () => {
  const { metafile } = await build({
    entryPoints: ['packages/ai-core/src/index.ts'],
    bundle: true,
    write: false,
    metafile: true,
    platform: 'neutral',
    format: 'esm',
    packages: 'external',
    tsconfigRaw: {},
  });
  for (const [file, info] of Object.entries(metafile.inputs)) {
    assert.match(file, /^packages\/(ai-core|contracts)\//);
    for (const dep of info.imports) if (dep.external) assert.equal(dep.path, 'zod', file);
  }
});
