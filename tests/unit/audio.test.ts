import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { apiInputs, connection, model, preset } from '../../packages/contracts/index.ts';
import { speechCapabilities, type Protocol } from '../../packages/contracts/catalog.ts';
import {
  audioSource,
  incoming,
  livePlan,
  speechPlan,
  transcriptionPlan,
} from '../../packages/ai-core/src/index.ts';
import {
  audioMime,
  decodeAudio,
  Mp3Frames,
  recordingMime,
} from '../../apps/api/src/modules/speech/audio.ts';
import { LiveTurns } from '../../apps/api/src/modules/realtime/turns.ts';

const base = { enabled: true, primary: false, name: 'audio' };
const conn = connection.parse({
  ...base,
  auth: 'bearer',
  base: 'https://example.com',
  timeout: 300,
  parallel: 1,
});
const create = (protocol: Protocol, upstream = 'default') =>
  model.parse({
    ...base,
    protocol,
    upstream,
    alias: 'sample',
    connection: randomUUID(),
    system: 'default instructions',
    template: preset(protocol),
    vision: false,
  });

test('audio validation requires complete MPEG layer III frames, not just ID3 or a sync prefix', () => {
  const header = Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 0, 2, 0, 0]);
  const first = Buffer.alloc(417);
  first.set([255, 251, 144, 100]);
  const second = Buffer.alloc(418);
  second.set([255, 251, 146, 100]);
  const mp3 = Buffer.concat([header, first, second]);
  assert.deepEqual(recordingMime(mp3), { mime: 'audio/mpeg', ext: 'mp3' });
  const frames = new Mp3Frames();
  const chunks = [];
  for (const x of mp3) chunks.push(frames.feed(Buffer.of(x)));
  chunks.push(frames.feed(Buffer.alloc(0), true));
  assert.deepEqual(Buffer.concat(chunks), mp3);
  for (const invalid of [
    Buffer.alloc(0),
    header,
    first.subarray(0, 4),
    mp3.subarray(0, -1),
    Buffer.alloc(64),
  ]) {
    assert.throws(() => audioMime(invalid), { status: 502, code: 'FORMAT' });
    assert.throws(() => recordingMime(invalid), { status: 400, code: 'FORMAT' });
  }
});
test('WAV validation checks RIFF boundaries, sample alignment and metadata padding', () => {
  const wave = Buffer.from(
    '524946463000000057415645666d74201000000001000100c05d000080bb0000020010004a554e4b01000000000064617461020000000000',
    'hex',
  );
  assert.equal(audioMime(wave), 'audio/wav');
  for (const index of [4, 24, 32, 40, 50]) {
    const invalid = Buffer.from(wave);
    invalid[index] += 2;
    assert.throws(() => audioMime(invalid), { code: 'FORMAT' });
  }
  assert.throws(() => audioMime(wave.subarray(0, -2)), { code: 'FORMAT' });
  assert.throws(() => decodeAudio('AAAA?'), { code: 'FORMAT' });
});
test('Gemini selects one PCM or WAV payload and rejects a partial or ambiguous answer', () => {
  const m = create('Gemini TTS');
  const part = (mimeType: string) => ({ inlineData: { mimeType, data: 'AAAA' } });
  const answer = (parts: unknown[], finishReason = 'STOP') =>
    audioSource(m, { candidates: [{ finishReason, content: { parts } }] });
  assert.deepEqual(answer([part('audio/L16;codec=pcm;rate=16000')]), {
    kind: 'pcm',
    rate: 16000,
    data: 'AAAA',
  });
  assert.equal(answer([part('audio/wav')]).kind, 'wav');
  assert.throws(() => answer([part('audio/wav')], 'MAX_TOKENS'), { code: 'INCOMPLETE' });
  assert.throws(() => answer([part('audio/wav'), part('audio/pcm')]), { code: 'FORMAT' });
});
test('per-model synthesis limits and options match upstream wire parameters', () => {
  const v = { model: 'sample', input: 'text' };
  const classic = create('Qwen TTS', 'qwen3-tts-flash');
  assert.equal(speechCapabilities(classic).maxInputLength, 600);
  assert.doesNotThrow(() => speechPlan(conn, classic, '', { ...v, input: '🎵'.repeat(600) }));
  assert.throws(() => speechPlan(conn, classic, '', { ...v, input: '🎵'.repeat(601) }), {
    code: 'INPUT_LENGTH',
  });
  assert(apiInputs.speech.safeParse({ input: '🎵'.repeat(4000) }).success);
  assert(!apiInputs.speech.safeParse({ input: '🎵'.repeat(4001) }).success);
  assert.throws(() => speechPlan(conn, classic, '', { ...v, speed: 1 }), { code: 'SPEED' });
  const model = create('Qwen TTS', 'qwen-audio-3.0-tts-plus');
  const data = speechPlan(
    conn,
    model,
    '',
    { ...v, volume: 0, speed: 0.5, pitch: 2, instructions: '试音', sampleRate: 24000 },
    true,
  );
  assert.equal(data.headers['X-DashScope-SSE'], 'enable');
  assert.deepEqual(data.body.input, {
    text: 'text',
    voice: data.body.input.voice,
    volume: 0,
    rate: 0.5,
    pitch: 2,
    instruction: '试音',
    sample_rate: 24000,
    format: 'mp3',
  });
  assert.throws(() => speechPlan(conn, model, '', { ...v, sampleRate: 9000 }), { code: 'OPTIONS' });
  assert.throws(() => speechPlan(conn, model, '', { ...v, format: 'wav' }, true), {
    code: 'FORMAT',
  });
  for (const id of ['tts-1', 'gpt-4o-mini-tts']) {
    const m = create('OpenAI Speech', id);
    assert.equal(speechCapabilities(m).instructions, id === 'gpt-4o-mini-tts');
    assert.equal(speechPlan(conn, m, '', { ...v, format: 'wav' }).body.response_format, 'wav');
  }
  const transcribe = transcriptionPlan(conn, create('OpenAI Transcription', 'asr'), '');
  assert.equal(transcribe.format, 'multipart');
  assert.deepEqual(transcribe.body, { model: 'asr', response_format: 'json' });
});
function live(protocol: Protocol = 'Gemini Live', auto = false) {
  const m = create(protocol);
  const plan = livePlan(conn, m, '', undefined, 'current instructions');
  assert.match(JSON.stringify(plan.setup), /current instructions/);
  assert.match(JSON.stringify(livePlan(conn, m, '').setup), /default instructions/);
  const sent: unknown[] = [],
    heard: unknown[] = [],
    timers: (number | undefined)[] = [];
  const turns = new LiveTurns(plan, auto, conn.timeout * 1000, {
    upstream: (e) => sent.push(e),
    notify: (e) => heard.push(e),
    play: (b) => heard.push(b),
    reset: (ms) => timers.push(ms),
  });
  const emit = (msg: object) => incoming(plan, msg).forEach((e) => turns.receive(e));
  const say = () => {
    turns.control('start');
    turns.pcm(Buffer.alloc(plan.inputRate));
    turns.control('commit');
  };
  return { turns, emit, heard, sent, timers, say };
}
test('interrupted Gemini usage and delayed terminal cannot end the next turn', () => {
  const { turns, emit, heard, sent, timers, say } = live();
  say();
  assert.equal(timers.at(-1), 300000);
  emit({ usageMetadata: { totalTokenCount: 99 } });
  emit({ serverContent: { interrupted: true } });
  say();
  turns.receive({ type: 'audio', data: 'stale' });
  assert.deepEqual(heard, [{ type: 'interrupted' }]);
  assert.equal(sent.filter((x) => JSON.stringify(x).includes('activityEnd')).length, 1);
  emit({ serverContent: { turnComplete: true }, usageMetadata: { totalTokenCount: 99 } });
  assert.equal(sent.filter((x) => JSON.stringify(x).includes('activityEnd')).length, 2);
  emit({ usageMetadata: { promptTokenCount: 7 } });
  emit({ usageMetadata: { responseTokenCount: 5 } });
  emit({ serverContent: { turnComplete: true } });
  emit({ usageMetadata: { totalTokenCount: 12 } });
  assert.deepEqual(turns.units, { input: 7, output: 5, total: 12 });
  say();
  emit({ serverContent: { interrupted: true, turnComplete: true } });
  say();
  emit({
    serverContent: { turnComplete: true },
    usageMetadata: { promptTokenCount: 0, responseTokenCount: 3 },
  });
  assert.deepEqual(turns.units, { input: 7, output: 8, total: 15 });
  assert.deepEqual(heard, [
    { type: 'interrupted' },
    { type: 'done' },
    { type: 'interrupted' },
    { type: 'done' },
  ]);
});
test('a second interruption before the first terminal discards only the pending speech', () => {
  const { turns, emit, say, heard, sent } = live();
  say();
  turns.control('interrupt');
  say();
  turns.control('interrupt');
  say();
  emit({ serverContent: { interrupted: true, turnComplete: true } });
  assert.equal(sent.filter((x) => JSON.stringify(x).includes('activityEnd')).length, 2);
  emit({ serverContent: { turnComplete: true } });
  assert.deepEqual(heard, [{ type: 'interrupted' }, { type: 'interrupted' }, { type: 'done' }]);
});
test('auto capture splits arbitrary PCM chunks at silence and commits the final speech once', () => {
  const { turns, heard, sent } = live('Qwen Omni Realtime', true);
  turns.control('start');
  turns.pcm(Buffer.alloc(32000));
  assert.deepEqual(sent, []);
  const data = Buffer.concat([Buffer.alloc(3200, 9), Buffer.alloc(19200)]);
  for (let i = 0; i < data.length; i += 122) turns.pcm(data.subarray(i, i + 122));
  assert.deepEqual(heard, [{ type: 'speech_started' }, { type: 'speech_stopped' }]);
  turns.pcm(Buffer.alloc(3202, 8));
  turns.control('commit');
  assert.deepEqual(heard.slice(2), [
    { type: 'interrupted' },
    { type: 'speech_started' },
    { type: 'speech_stopped' },
    { type: 'capture_stopped', waiting: true },
  ]);
  assert(sent.some((e) => JSON.stringify(e).includes('response.cancel')));
  turns.receive({ type: 'interrupted' });
  turns.receive({ type: 'done', usage: {} });
  assert.throws(() => turns.pcm(Buffer.alloc(440)));
  assert.equal(sent.filter((e) => JSON.stringify(e).includes('response.create')).length, 2);
});
test('manual mode still rejects malformed, out-of-order and overlong input', () => {
  const { turns } = live('OpenAI Realtime');
  assert.throws(() => turns.pcm(Buffer.alloc(20)));
  turns.control('start');
  for (const n of [0, 1, 48002]) assert.throws(() => turns.pcm(Buffer.alloc(n)));
  assert.throws(() => turns.control('commit'));
  for (let i = 0; i < 60; i++) turns.pcm(Buffer.alloc(48000));
  assert.throws(() => turns.pcm(Buffer.alloc(2)));
});
