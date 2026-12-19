import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { connection, model, preset, chatInput } from '../packages/contracts/index.ts';
import { protocols, specs, type Protocol } from '../packages/contracts/catalog.ts';
import { assistant, textPlan, readText } from '../packages/model-core/text.ts';
import { speechPlan, audioSource } from '../packages/model-core/audio.ts';
import { livePlan, incoming, events } from '../packages/model-core/live.ts';
const base = { enabled: true, primary: false, name: 'sample' };
const conn = connection.parse({
  ...base,
  auth: 'bearer',
  base: 'https://example.com',
  timeout: 20,
  parallel: 1,
});
const create = (protocol: Protocol) =>
  model.parse({
    ...base,
    protocol,
    upstream: 'upstream',
    alias: 'sample',
    vision: true,
    connection: randomUUID(),
    system: 'only for assist',
    template: preset(protocol),
  });
test('all presets validate, including existing image templates', () => {
  for (const p of protocols) assert.equal(create(p).protocol, p);
});
test('text context stays separate from assistant instructions', () => {
  const v = chatInput.parse({
    model: 'sample',
    messages: [
      { role: 'system', content: 'original system' },
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi' },
      { role: 'user', content: 'again' },
    ],
    temperature: 0,
  });
  for (const protocol of protocols.filter((p) => specs[p].kind === 'text')) {
    const m = create(protocol),
      req = textPlan(conn, m, '', v);
    assert.equal(JSON.stringify(req.body).includes('only for assist'), false);
    assert(JSON.stringify(req.body).includes('original system'));
    assert(JSON.stringify(req.body).includes('"temperature":0'));
    if (protocol === 'Gemini Text') assert.equal(req.body.contents[1].role, 'model');
    const vision = assistant(conn, m, '', 'look', [{ mime: 'image/png', data: 'AQ==' }]);
    assert(JSON.stringify(vision.body).includes('AQ=='));
  }
  const answer = readText(create('Gemini Text'), {
    candidates: [{ content: { parts: [{ thought: true, text: 'reasoning' }, { text: 'ok' }] } }],
    usageMetadata: { promptTokenCount: 0 },
  });
  assert.deepEqual(answer, { reason: 'stop', text: 'ok', usage: { prompt_tokens: 0 } });
});
test('speech requires supported voices and provider options', () => {
  const v = { model: 'sample', input: 'audio' };
  assert.throws(() => speechPlan(conn, create('Gemini TTS'), '', { ...v, speed: 1.5 }));
  assert.throws(() => speechPlan(conn, create('Qwen TTS'), '', { ...v, voice: 'unknown' }));
  assert.equal(
    speechPlan(conn, create('MiniMax T2A'), '', { ...v, speed: 1.2 }).body.voice_setting.speed,
    1.2,
  );
  assert.throws(() => audioSource(create('MiniMax T2A'), { data: { audio: 'not hex' } }));
  assert.throws(() =>
    audioSource(create('Gemini TTS'), {
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'a' } }] } }],
    }),
  );
});
test('manual turn boundaries, Gemini PCM and server errors', () => {
  const plan = livePlan({ ...conn, auth: 'x-goog-api-key' }, create('Gemini Live'), '');
  assert.deepEqual(events(plan, 'commit'), [{ realtimeInput: { activityEnd: {} } }]);
  assert.deepEqual(incoming(plan, { serverContent: { interrupted: true } }), [{ type: 'interrupted' }]);
  assert.throws(() => incoming(plan, { error: { message: 'untrusted' } }), /实时模型/);
  const realtime = livePlan(conn, create('OpenAI Realtime'), '');
  assert.equal(realtime.inputRate, 24000);
  assert.deepEqual(events(realtime, 'commit'), [
    { type: 'input_audio_buffer.commit' },
    { type: 'response.create' },
  ]);
});
