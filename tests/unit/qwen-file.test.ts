import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { qwenFileProtocol, qwenFileMode } from '../../packages/contracts/qwen-file.ts';
import { qwenFormUrl, shownProtocol } from '../../apps/web/src/features/settings/modelConfig.ts';
import { connection, model, preset } from '../../packages/contracts/index.ts';
import { transcriptionPlan, qwenFileText } from '../../packages/ai-core/src/index.ts';

const upstream = 'qwen-audio-3.1-asr-flash';
const route = '/api/v1/services/aigc/multimodal-generation/generation';
const base = 'https://example.cn-beijing.maas.aliyuncs.com';
const c = connection.parse({
  enabled: true, primary: false, name: 'file', auth: 'bearer', base, timeout: 60, parallel: 1,
});
const saved = model.parse({
  enabled: true, primary: false, name: 'file', alias: 'old-file', connection: randomUUID(),
  upstream, protocol: 'OpenAI Transcription', system: '', vision: false,
  template: { ...preset('OpenAI Transcription'), route },
});

test('existing Bailian file setup selects native JSON, never OpenAI multipart or a new host', () => {
  const plan = transcriptionPlan(c, saved, 'demo');
  assert.equal(plan.url, base + route);
  assert.equal(plan.format, 'json');
  assert.deepEqual(plan.headers, { Authorization: 'Bearer demo', 'X-DashScope-SSE': 'disable' });
  assert.equal(plan.body.input.messages[0].content[0].type, 'input_audio');
  assert.equal(plan.body.model, upstream);
  assert(!JSON.stringify(plan.body).includes('demo'));
  for (const other of [
    { ...saved, upstream: upstream + '-filetrans' },
    { ...saved, template: preset('OpenAI Transcription') },
  ]) assert.equal(transcriptionPlan(c, other, '').format, 'multipart');
  assert.equal(transcriptionPlan({ ...c, base: base + '.example' }, saved, '').format, 'multipart');
});

test('Bailian reads the whole output instead of the last sentence or a top-level text field', () => {
  const raw = { output: { text: 'First. Second.', sentence: { text: 'Second.', sentence_end: true } } };
  assert.equal(qwenFileText(raw, 'demo'), raw.output.text);
  assert.equal(qwenFileText({ output: { text: '' } }, ''), '');
  for (const bad of [
    { text: 'wrong' }, { ...raw, code: 'Rejected' }, { ...raw, error: { message: 'demo' } },
    { output: { text: 'x', status: 'failed' } }, { output: { text: 'demo' } },
    { output: { text: 'x', sentence: { sentence_end: false } } }, { output: { text: 5 } },
  ]) assert.throws(() => qwenFileText(bad, 'demo'));
});

test('Bailian file preset restricts the destination, model and authentication before sending', () => {
  const m = { ...saved, protocol: qwenFileProtocol, template: preset(qwenFileProtocol) } as const;
  const original = { ...saved, endpoint: { ...c, mask: 'stored' } };
  assert.equal(shownProtocol(original), qwenFileProtocol);
  assert.equal(original.protocol, 'OpenAI Transcription');
  assert.equal(m.template.route, route);
  for (const region of ['cn-beijing', 'ap-southeast-1']) {
    const host = 'my-1.' + region + '.maas.aliyuncs.com';
    const endpoint = 'https://' + host;
    for (const raw of [host, endpoint, endpoint + '/', endpoint + '/api/v1/', endpoint + route])
      assert.equal(qwenFormUrl(qwenFileProtocol, upstream, raw), endpoint + route);
    for (const ext of ['wav', 'mp3'] as const) {
      const req = transcriptionPlan({ ...c, base: endpoint }, m, 'demo',
        { audio: { ext, base64: 'AA==' } });
      assert.deepEqual(req.body.parameters, { format: ext });
      const mime = ext === 'wav' ? 'wav' : 'mpeg';
      assert.equal(req.body.input.messages[0].content[0].input_audio.data,
        'data:audio/' + mime + ';base64,AA==');
      assert.equal(req.url, endpoint + route);
    }
  }
  const wrong = [base + '.example', base + '/other', base + ':443', 'http://mock:9090',
    base.replace('cn-beijing', 'us-east-1'), base.replace('https:', 'http:')];
  for (const target of wrong)
    assert.throws(() => transcriptionPlan({ ...c, base: target }, m, 'demo'));
  for (const auth of ['custom', 'none', 'x-api-key'] as const)
    assert.throws(() => transcriptionPlan({ ...c, auth }, m, 'demo'));
  for (const cfg of [
    { ...m, upstream: upstream + '-realtime' },
    { ...m, template: { ...m.template, route: '/wrong' } },
    { ...m, template: { ...m.template, headers: { 'x-extra': 'other' } } },
  ]) assert.throws(() => transcriptionPlan(c, cfg, 'demo'));
  assert.equal(qwenFileMode(m, c, true), 'invalid');
  assert.equal(qwenFormUrl(qwenFileProtocol, upstream, base + '/custom'), base + '/custom');
  assert.equal(qwenFormUrl(qwenFileProtocol, upstream, ''), '');
});

test('exact Bailian target is independent of how existing base and route are split', () => {
  for (const prefix of ['', '/', '/api/v1', '/api/v1/', route]) {
    const tail = route.slice(prefix.replace(/\/$/, '').length);
    const endpoint = { ...c, base: base + prefix };
    const m = { ...saved, template: { ...saved.template, route: tail } };
    assert.equal(shownProtocol({ ...m, endpoint: { ...endpoint, mask: 'stored' } }), qwenFileProtocol);
    const plan = transcriptionPlan(endpoint, m, 'demo');
    assert.equal(plan.format, 'json');
    assert.equal(plan.url, base + route);
  }
  for (const prefix of ['/wrong', '/api/v1', '/api/..', '/api//v1'])
    assert.equal(transcriptionPlan({ ...c, base: base + prefix }, saved, 'demo').format, 'multipart');
});

test('Bailian unfinished and invalid completion flags cannot verify an interim text', () => {
  const output = { text: 'half' };
  for (const status of ['running', 'processing', 'PENDING', 'waiting', 0, {}]) {
    assert.throws(() => qwenFileText({ status, output }, ''));
    assert.throws(() => qwenFileText({ output: { ...output, status } }, ''));
  }
  for (const value of ['false', 'true', 0, null, []]) {
    assert.throws(() => qwenFileText({ output: { ...output, sentence: { sentence_end: value } } },
      ''));
    assert.throws(() => qwenFileText({ output, completed: value }, ''));
  }
});
