import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { livePlan } from '../../packages/ai-core/src/index.ts';
import {
  connection,
  model,
  preset,
  sessionInput,
  apiInputs,
  speechInput,
} from '../../packages/contracts/index.ts';
import { describe, voiceList } from '../../packages/contracts/catalog.ts';
import { qwenOmni, qwenTts } from '../../packages/contracts/qwen-audio.ts';
import { omni38, omniRoute } from '../../packages/contracts/qwen-omni.ts';
import { qwenFormUrl, splitEndpoint } from '../../apps/web/src/features/settings/modelConfig.ts';
import { api, matches } from './public-contract.ts';

const protocol = 'Qwen Omni Realtime';
const plus = 'qwen3.5-omni-plus-realtime';
const legacy = 'qwen3-omni-flash-realtime-2025-09-15';
const workspace = 'demo.cn-beijing.maas.aliyuncs.com';
const base = 'https://' + workspace;
const common = { enabled: true, primary: true, name: '千问' };
const conn = connection.parse({ ...common, base, timeout: 25, parallel: 1, auth: 'bearer' });

function omni(upstream: string, voices?: string[]) {
  return model.parse({
    ...common,
    alias: 'live',
    protocol,
    upstream,
    connection: randomUUID(),
    template: { ...preset(protocol), route: '/compatible-mode/v1' },
    voices,
    vision: false,
    system: '简短回答',
  });
}

test('Omni preserves the workspace and derives one WebSocket model parameter', () => {
  for (const host of [workspace, 'demo.ap-southeast-1.maas.aliyuncs.com']) {
    for (const raw of [
      host,
      host + '/compatible-mode/v1',
      'https://' + host + '/v1/realtime',
      'wss://' + host + omniRoute + '?model=' + plus,
      'wss://' + host + '/wrong',
    ]) {
      const url = qwenFormUrl(protocol, omni38, raw);
      assert.equal(url, 'wss://' + host + omniRoute);
      assert.deepEqual(splitEndpoint(url.replace('wss:', 'https:')), {
        base: 'https://' + host,
        route: omniRoute,
      });
    }
  }
  for (const url of ['wss://alice@' + workspace, 'wss://' + workspace + '/?key=x', base + '/#x']) {
    const normalized = qwenFormUrl(protocol, omni38, url);
    assert.throws(() => splitEndpoint(normalized.replace('wss:', 'https:')));
  }
  const relay = 'https://proxy.invalid/provider/live';
  assert.equal(qwenOmni.endpoint(plus, relay), relay);
  for (const id of [
    'qwen3.5-omni-plus',
    'qwen3-tts-flash-realtime',
    'qwen3.8-livetranslate-flash-realtime',
    'unknown',
  ]) {
    assert.equal(qwenOmni.endpoint(id, base), base);
    assert.deepEqual(qwenOmni.choices(id, base), []);
    assert.deepEqual(voiceList(omni(id, ['retained'])), ['retained']);
  }
});

test('Omni model lists, preview, ticket input and session setup agree for every system voice', () => {
  const schema =
    api.paths['/v1/realtime/sessions'].post.requestBody.content['application/json'].schema;
  assert.equal(qwenOmni.ids.length, 6);
  for (const id of qwenOmni.ids) {
    const m = omni(id);
    const row = describe(m, base);
    const studio = describe(m, base, true);
    assert(!('voiceLabels' in row));
    assert.deepEqual(row.voices, studio.voices);
    assert.equal(row.voices.length, id === legacy ? 17 : 56);
    assert.equal(row.voices[0], id === legacy ? 'Cherry' : 'Tina');
    assert.equal(new Set(studio.voiceLabels).size, row.voices.length);
    assert(studio.voiceLabels?.every((label) => /\p{Script=Han}/u.test(label)));
    for (const voice of row.voices) {
      const input = sessionInput.parse({ model: 'live', voice });
      assert(matches(schema, apiInputs.realtime.parse({ voice: input.voice })));
      assert.deepEqual(omni(id, [voice]).voices, [voice]);
      const plan = livePlan(conn, m, '', input.voice);
      assert.equal(plan.url, base + omniRoute + '?model=' + id);
      assert.equal(plan.inputRate, 16000);
      assert.equal(plan.outputRate, 24000);
      const { session } = JSON.parse(JSON.stringify(plan.setup));
      assert.equal(session.instructions, m.system);
      assert.equal(session.turn_detection, null);
      if (id === omni38) {
        assert.equal(session.audio.output.voice, voice);
        assert.equal(session.audio.input.format.sample_rate, plan.inputRate);
        assert.equal(session.audio.output.format.sample_rate, plan.outputRate);
        assert(!('voice' in session));
      } else assert.equal(session.voice, voice);
    }
  }
});

test('Omni rejects off-model voices, preserves previous custom IDs and isolates TTS names', () => {
  const saved = ['Liora Mira', 'my-custom', 'Ethan', 'longanlingxin_v3.1'];
  const m = omni(omni38, saved);
  assert.deepEqual(voiceList(m).slice(0, 3), ['Liora Mira', 'my-custom', 'Tina']);
  assert.deepEqual(qwenOmni.custom(saved), ['my-custom']);
  assert.deepEqual(qwenOmni.labels(['Mia', 'longanlingxin', 'Liora Mira']), [
    '舒然',
    '龙安灵心',
    '清欢',
  ]);
  assert.deepEqual(qwenTts.labels(['Mia']), ['乖小妹']);
  assert(voiceList(m).includes('longanlingxin'));
  assert.doesNotThrow(() => livePlan(conn, m, '', 'my-custom'));
  for (const voice of ['Ethan', 'Cherry', 'longanlingxin_v3.1', '龙安灵心', 'unknown']) {
    assert.throws(() => livePlan(conn, m, '', voice), { code: 'VOICE' });
  }
  assert.throws(() => livePlan(conn, omni(plus), '', 'longanlingxin'), { code: 'VOICE' });
  assert.throws(() => livePlan(conn, omni(legacy), '', 'Liora Mira'), { code: 'VOICE' });
  assert.deepEqual(m.voices, saved);
  assert(!model.safeParse({ ...m, protocol: 'OpenAI Realtime' }).success);
  for (const voice of ['Eldric Sage', 'bad voice', 'Liora  Mira', 'liora mira']) {
    assert(!sessionInput.safeParse({ model: 'live', voice }).success);
  }
  assert(!speechInput.safeParse({ model: 'reader', voice: 'Liora Mira', input: 'x' }).success);
});
