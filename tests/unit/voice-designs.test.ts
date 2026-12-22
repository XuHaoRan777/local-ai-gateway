import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { connection, model, preset } from '../../packages/contracts/index.ts';
import { checkedVoice, confirmDeletion, createdVoice, designOrigin, designPlan } from '../../packages/ai-core/src/index.ts';

const base = 'https://workspace-29.cn-beijing.maas.aliyuncs.com';
const upstream = 'qwen-audio-3.1-tts-plus';
const c = connection.parse({
  enabled: true, primary: false, name: 'design', auth: 'bearer', base, timeout: 30, parallel: 1,
});
const m = model.parse({
  enabled: true, primary: false, name: 'read', alias: 'read', connection: randomUUID(),
  upstream, protocol: 'Qwen TTS', system: '', vision: false, template: preset('Qwen TTS'),
});

test('design follows only the effective native Beijing Plus endpoint with standard authentication', () => {
  assert.equal(designOrigin(m, c), base);
  assert.equal(designOrigin({ ...m, template: { ...m.template, route: '/v1/audio/speech' } }, c), base);
  for (const url of [
    'https://dashscope.aliyuncs.com', base.replace('cn-beijing', 'ap-southeast-1'),
    base + '.example.com', 'http://mock:9090', base.replace('https:', 'http:'), base + ':8443',
    'https://cn-beijing.maas.aliyuncs.com', base.replace('workspace-29', 'one.two'),
  ]) assert.equal(designOrigin(m, { ...c, base: url }), undefined);
  for (const auth of ['none', 'custom', 'x-api-key'] as const)
    assert.equal(designOrigin(m, { ...c, auth }), undefined);
  assert.equal(designOrigin({ ...m, upstream: upstream + '-latest' }, c), undefined);
  assert.equal(designOrigin({ ...m, protocol: 'OpenAI Speech' }, c), undefined);
  assert.equal(designOrigin({ ...m, template: { ...m.template, headers: { Foo: 'bar' } } }, c), undefined);
  const input = { id: randomUUID(), prompt: 'An adult narrator', previewText: 'An example sentence for a test.' };
  const plan = designPlan(base, 'demo', { action: 'create_voice', prefix: 'abc123', input });
  assert.equal(plan.url, base + '/api/v1/services/audio/tts/customization');
  assert.deepEqual(plan.headers, { Authorization: 'Bearer demo' });
  assert.deepEqual(plan.body.input.language_hints, ['en']);
  assert(!JSON.stringify(plan.body).includes(input.id));
});

test('only consistent, single-resource replies can grant access or confirm deletion', () => {
  const voice = upstream + '-vd-abc-123';
  const item = { target_model: upstream, voice_id: voice, status: 'OK' };
  const receipt = { usage: { count: 1 }, request_id: 'qa-request' };
  assert.equal(createdVoice({ ...receipt, output: item }, 'abc'), voice);
  assert.throws(() => createdVoice({ ...receipt, output: item }, 'ab'));
  assert.equal(checkedVoice({ ...receipt, output: item }, voice), 'ready');
  for (const bad of [{ code: 'Denied' }, { error: {} }, { errors: ['bad'] }, { success: false },
    { completed: false }, { target_model: 'other' }, { voice_id: voice + 'x' }]) {
    assert.throws(() => checkedVoice({ ...receipt, output: { ...item, ...bad } }, voice));
    assert.throws(() => confirmDeletion({ ...receipt, output: bad }));
  }
  confirmDeletion({ ...receipt, output: {} });
  for (const bad of [{ usage: { count: 2 } }, { request_id: ' ' }, { output: [] }, { error: 'invalid' }])
    assert.throws(() => confirmDeletion({ ...receipt, output: {}, ...bad }));
});
