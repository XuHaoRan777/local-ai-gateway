import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { speechPlan } from '../../packages/ai-core/src/index.ts';
import {
  connection,
  model,
  preset,
  sessionInput,
  speechInput,
} from '../../packages/contracts/index.ts';
import { describe, voiceList } from '../../packages/contracts/catalog.ts';
import {
  audioTtsRoute,
  classicTtsRoute,
  customQwenVoices,
  qwenEndpoint,
  qwenTtsModels,
  qwenVoiceChoices,
  qwenVoiceLabels,
} from '../../packages/contracts/qwen-tts.ts';
import { qwenFormUrl } from '../../apps/web/src/features/settings/modelConfig.ts';

const host = 'https://test.cn-beijing.maas.aliyuncs.com';
const singapore = 'https://test.ap-southeast-1.maas.aliyuncs.com';
const plus = 'qwen-audio-3.1-tts-plus';
const flash = 'qwen-audio-3.1-tts-flash';
const classic = 'qwen3-tts-flash';
const common = { enabled: true, primary: true, name: 'Qwen' };
const c = connection.parse({ ...common, base: host, timeout: 25, parallel: 1, auth: 'bearer' });
function reader(upstream: string, voices?: string[]) {
  return model.parse({
    ...common,
    alias: 'reader',
    protocol: 'Qwen TTS',
    connection: randomUUID(),
    upstream,
    template: { ...preset('Qwen TTS'), route: '/compatible-mode/v1' },
    voices,
    vision: false,
    system: '',
  });
}
const input = { model: 'reader', input: '测试' };

test('Qwen endpoint matching preserves the workspace, validation and explicit relay paths', () => {
  for (const base of [host, singapore, 'https://dashscope.aliyuncs.com']) {
    for (const path of [
      '',
      '/',
      '/compatible-mode/v1',
      '/api/v1/',
      classicTtsRoute,
      audioTtsRoute,
    ]) {
      assert.equal(qwenEndpoint(plus, base + path), base + audioTtsRoute);
      assert.equal(qwenEndpoint(classic, base + path), base + classicTtsRoute);
      assert.equal(qwenFormUrl(plus, base.slice(8) + path), base + audioTtsRoute);
    }
  }
  for (const url of [
    'https://proxy.invalid/relay/tts',
    host + '/?key=x',
    'https://user@host.invalid/',
    host + '/test#hash',
    'https://',
  ]) {
    assert.equal(qwenEndpoint(plus, url), url);
  }
  for (const id of [
    'unknown',
    'qwen3-tts-flash-realtime',
    'qwen-audio-3.1-tts-plus-copy',
    'constructor',
  ]) {
    assert.equal(qwenEndpoint(id, host), host);
    assert.deepEqual(qwenVoiceChoices(id, host), []);
    assert.deepEqual(voiceList(reader(id, ['existing'])), ['existing']);
  }
});

test('Qwen catalog and the speech request accept the same IDs, with Chinese labels confined to Studio', () => {
  for (const upstream of qwenTtsModels) {
    const m = reader(upstream);
    const api = describe(m, host);
    const studio = describe(m, host, true);
    assert(!('voiceLabels' in api) && !('upstream' in studio));
    assert.deepEqual(api.voices, studio.voices);
    assert(api.voices.length > 0);
    assert.equal(new Set(api.voices).size, api.voices.length);
    assert.equal(new Set(studio.voiceLabels).size, api.voices.length);
    assert(studio.voiceLabels?.every((name) => /\p{Script=Han}/u.test(name)));
    for (const id of api.voices) {
      const v = speechInput.parse({ ...input, voice: id });
      const req = speechPlan(c, m, '', v);
      assert.equal(
        req.url,
        host + (upstream.startsWith('qwen-audio') ? audioTtsRoute : classicTtsRoute),
      );
      assert.equal(req.body.input.voice, id);
      assert.deepEqual(reader(upstream, [id]).voices, [id]);
    }
  }
  assert.deepEqual(qwenVoiceLabels(voiceList(reader(plus))), [
    '龙安灵心',
    '许南川',
    '龙安欢',
    '龙安风悦',
  ]);
  assert.equal(voiceList(reader('qwen-audio-3.0-tts-plus')).length, 2);
  assert.equal(voiceList(reader('qwen-audio-3.0-tts-flash')).length, 12);
  assert.equal(voiceList(reader(classic)).length, 48);
  assert.equal(voiceList(reader('qwen3-tts-flash-2025-09-18')).length, 17);
  assert(!sessionInput.safeParse({ model: 'live', voice: 'Ono Anna' }).success);
  assert(!speechInput.safeParse({ ...input, voice: 'Ono  Anna' }).success);
});

test('default, custom and incompatible voices stay separate without changing the saved row', () => {
  const saved = ['xunanchuan_v3.1', 'my-custom', 'Cherry', 'longanlingxin_v3.1'];
  const m = reader(plus, saved);
  assert.deepEqual(customQwenVoices(saved), ['my-custom']);
  const labels = qwenVoiceLabels(['custom-b', 'custom-a']);
  assert.deepEqual(qwenVoiceLabels(['custom-a', 'custom-b']), labels.reverse());
  assert.deepEqual(voiceList(m), [
    'xunanchuan_v3.1',
    'my-custom',
    'longanlingxin_v3.1',
    'longanhuan_v3.1',
    'longanfengyue_v3.1',
  ]);
  assert.equal(speechPlan(c, m, '', input).body.input.voice, saved[0]);
  assert.equal(
    speechPlan(c, m, '', { ...input, voice: 'my-custom' }).body.input.voice,
    'my-custom',
  );
  assert.deepEqual(m.voices, saved);
  for (const voice of ['Cherry', 'longanlingxin', 'longxiaoxia_v3.1', 'unknown']) {
    assert.throws(() => speechPlan(c, m, '', { ...input, voice }), { code: 'VOICE' });
  }
  const other = { ...m, protocol: 'OpenAI Speech' as const, voices: ['alloy'] };
  assert.deepEqual(voiceList(other), ['alloy']);
  assert.equal(speechPlan(c, other, '', input).url, host + '/compatible-mode/v1');
});

test('3.1 Flash expands beyond 64 saved items and omits Beijing-only voices in Singapore', () => {
  const m = reader(flash, ['yuxiaoyun_v3.1']);
  assert.equal(describe(m, host).voices.length, 153);
  assert.equal(describe(m, singapore).voices.length, 84);
  assert(!voiceList(m, singapore).includes('yuxiaoyun_v3.1'));
  assert(voiceList(m, singapore).includes('Emily_v3.1'));
  assert.throws(
    () => speechPlan({ ...c, base: singapore }, m, '', { ...input, voice: 'yuxiaoyun_v3.1' }),
    { code: 'VOICE' },
  );
  assert.equal(speechPlan(c, m, '', input).body.input.voice, 'yuxiaoyun_v3.1');
});
