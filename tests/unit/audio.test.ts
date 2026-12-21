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
  audioProduct,
  audioMime,
  decodeAudio,
  isEncodedMp3,
  Mp3Frames,
  qwenDownload,
  recordingMime,
} from '../../apps/api/src/modules/speech/audio.ts';
import { PcmStream } from '../../apps/api/src/modules/speech/pcm-stream.ts';
import { alignmentOptions, synthesisOptions } from '../../packages/contracts/speech.ts';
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
  assert(isEncodedMp3(mp3.subarray(0, -2)));
  assert(isEncodedMp3(Buffer.concat([first, second]).subarray(0, -2)));
  assert(!isEncodedMp3(Buffer.from([0xff, 0xfb, 0x90, 0x64, 0, 0])));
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
  assert.equal(audioMime(wave, 24000), 'audio/wav');
  assert.throws(() => audioMime(wave, 16000), { status: 502, code: 'FORMAT' });
  for (const index of [4, 24, 32, 40, 50]) {
    const invalid = Buffer.from(wave);
    invalid[index] += 2;
    assert.throws(() => audioMime(invalid), { code: 'FORMAT' });
  }
  assert.throws(() => audioMime(wave.subarray(0, -2)), { code: 'FORMAT' });
  for (const size of [0, 1, 0xffffffff]) {
    const bad = Buffer.from(wave);
    bad.writeUInt32LE(size, 50);
    assert.throws(() => audioMime(bad), { code: 'FORMAT' });
    assert.throws(() => recordingMime(bad), { status: 400, code: 'FORMAT' });
  }
  const extended = Buffer.concat([
    wave.subarray(0, 36),
    Buffer.from('16001000040000000100000000001000800000aa00389b71', 'hex'),
    wave.subarray(36),
  ]);
  extended.writeUInt32LE(extended.length - 8, 4);
  extended.writeUInt32LE(40, 16);
  extended.writeUInt16LE(0xfffe, 20);
  const original = Buffer.from(extended);
  assert.equal(audioMime(extended, 24000), 'audio/wav');
  assert.equal(recordingMime(extended).ext, 'wav');
  const truncated = Buffer.from(wave);
  truncated.writeUInt16LE(0xfffe, 20);
  assert.throws(() => recordingMime(truncated), { status: 400, code: 'FORMAT' });
  assert.deepEqual(extended, original);
  for (const offset of [32, 38, 44, 59]) {
    const bad = Buffer.from(extended);
    bad[offset]++;
    assert.throws(() => audioMime(bad), { code: 'FORMAT' });
  }
  assert.throws(() => decodeAudio('AAAA?'), { code: 'FORMAT' });
});
test('Qwen Plus completed downloads: measured default and WAV 24 kHz header', () => {
  // Both 2026-12-20 probes returned this 44-byte layout and 53760 bytes of PCM.
  const file = Buffer.alloc(53804, 0x55);
  Buffer.from(
    '52494646bfffff7f57415645666d74201000000001000100c05d000080bb000002001000646174619bffff7f',
    'hex',
  ).copy(file);
  const plus = 'qwen-audio-3.1-tts-plus';
  assert.throws(() => recordingMime(file), { code: 'FORMAT', status: 400 });
  assert.throws(() => audioMime(file), { code: 'FORMAT', status: 502 });
  const fixed = qwenDownload(plus, file, true);
  for (const rate of [undefined, 24000]) {
    assert.equal(audioMime(fixed, rate), 'audio/wav');
  }
  assert.equal(fixed.readUInt32LE(4), 53796);
  assert.equal(fixed.readUInt32LE(40), 53760);
  assert.deepEqual(fixed.subarray(8, 40), file.subarray(8, 40));
  assert.deepEqual(fixed.subarray(44), file.subarray(44));
  assert.strictEqual(qwenDownload(plus, fixed, true), fixed);
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x64]);
  const mp3 = Buffer.concat([frame, frame, frame, frame]);
  for (const encoded of [mp3, mp3.subarray(0, -2), fixed]) {
    const nested = Buffer.concat([file.subarray(0, 44), encoded]);
    assert.throws(() => qwenDownload(plus, nested, true), { code: 'FORMAT' });
  }
  assert.throws(() => audioMime(fixed, 16000), { code: 'FORMAT' });
  assert.throws(() => audioMime(qwenDownload(plus, file, false)), { code: 'FORMAT' });
  assert.throws(() => audioMime(qwenDownload('qwen-audio-3.1-tts-flash', file, true)), {
    code: 'FORMAT',
  });
  for (const n of [44, 45, file.length - 1])
    assert.throws(() => audioMime(qwenDownload(plus, file.subarray(0, n), true)), {
      code: 'FORMAT',
    });
  for (const offset of [4, 12, 16, 20, 22, 28, 32, 34, 36, 40]) {
    const bad = Buffer.from(file);
    bad[offset]++;
    assert.throws(() => audioMime(qwenDownload(plus, bad, true)), { code: 'FORMAT' });
  }
});
test('synthesis checks the requested rate on every MP3 frame, including split headers', () => {
  const frame = Buffer.alloc(192);
  frame.set([0xff, 0xf3, 0x84, 0xc0]); // MPEG-2 Layer III, 64 kbps, 24 kHz
  const other = Buffer.alloc(288);
  other.set([0xff, 0xf3, 0x88, 0xc0]); // 16 kHz
  assert.equal(audioMime(frame, 24000), 'audio/mpeg');
  assert.equal(audioMime(other, 16000), 'audio/mpeg');
  assert.throws(() => audioMime(Buffer.concat([frame, other]), 24000), { code: 'FORMAT' });
  const stream = new Mp3Frames(24000);
  assert.deepEqual(stream.feed(Buffer.concat([frame, other.subarray(0, 3)])), frame);
  assert.throws(() => stream.feed(other.subarray(3)), { code: 'FORMAT' });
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
  assert.throws(
    () => audioSource(m, { candidates: [{ content: { parts: [part('audio/wav')] } }] }),
    {
      code: 'INCOMPLETE',
    },
  );
  assert.throws(() => answer([part('audio/wav')], 'MAX_TOKENS'), { code: 'INCOMPLETE' });
  assert.throws(() => answer([part('audio/wav'), part('audio/pcm')]), { code: 'FORMAT' });
  for (const mime of [
    'audio/L16;rate=24000;channels=2',
    'audio/L16;rate=16000Hz',
    'audio/pcm;codec=mp3',
    'audio/L16;rate=24000;rate=16000',
    'audio/pcm;bits=8',
  ])
    assert.throws(() => answer([part(mime)]), { code: 'FORMAT' });
});
test('incomplete or invalid envelopes never provide a download or a final file', () => {
  const qwen = create('Qwen TTS', 'qwen-audio-3.1-tts-flash');
  const mini = create('MiniMax T2A');
  const output = { audio: { url: 'https://example.invalid/test' } };
  assert.throws(() => audioSource(qwen, { output }), { code: 'INCOMPLETE' });
  assert.throws(() => audioSource(qwen, { output: { ...output, finish_reason: 'null' } }), {
    code: 'INCOMPLETE',
  });
  assert.throws(
    () => audioSource(qwen, { output: { finish_reason: 'stop', audio: { data: 'AAAA' } } }),
    { code: 'FORMAT' },
  );
  assert.throws(() => audioSource(mini, { data: { status: 1, audio: 'fffb' } }), {
    code: 'INCOMPLETE',
  });
  for (const audio of ['', 'fff', 'zz']) {
    assert.throws(() => audioSource(mini, { data: { status: 2, audio } }), { code: 'FORMAT' });
  }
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
  for (const format of [undefined, 'wav', 'mp3'] as const) {
    for (const sampleRate of [undefined, 16000, 24000]) {
      const request = speechPlan(conn, model, '', { ...v, format, sampleRate });
      const sent = JSON.parse(JSON.stringify(request.body.input));
      assert.equal(sent.format, format);
      assert.equal(sent.sample_rate, sampleRate);
    }
  }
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

test('Plus options are scoped to the protocol, exact model and system voice for both operations', () => {
  const upstream = 'qwen-audio-3.1-tts-plus';
  const plus = { ...create('Qwen TTS', upstream), voices: ['kept-custom'] };
  for (const stream of [true, false]) {
    for (const voice of [
      'longanlingxin_v3.1',
      'xunanchuan_v3.1',
      'longanhuan_v3.1',
      'longanfengyue_v3.1',
    ]) {
      const options = synthesisOptions(plus, voice, stream);
      assert.deepEqual(options.languages, ['zh', 'en']);
      assert.deepEqual(options.emotions, ['happy', 'sad']);
      for (const f of options.formats)
        for (const sampleRate of f.sampleRates) {
          const req = speechPlan(
            conn,
            plus,
            '',
            {
              model: plus.alias,
              input: 'test',
              voice,
              format: f.format ?? undefined,
              language: 'en',
              emotion: 'sad',
              sampleRate,
            },
            stream,
          );
          assert.equal(
            req.body.input.format,
            f.format === 'pcm' ? 'wav' : (f.format ?? (stream ? 'mp3' : undefined)),
          );
          assert.equal(req.body.input.sample_rate, sampleRate);
          assert.equal(req.body.input.instruction, '请用悲伤的语气朗读。');
          assert.deepEqual(req.body.input.language_hints, ['en']);
        }
    }
    for (const model of [
      plus,
      create('Qwen TTS', 'qwen-audio-3.1-tts-flash'),
      create('OpenAI Speech', upstream),
    ]) {
      const voice =
        model === plus
          ? 'kept-custom'
          : model.protocol === 'Qwen TTS'
            ? 'xunanchuan_v3.1'
            : 'alloy';
      assert.deepEqual(synthesisOptions(model, voice, stream).languages, []);
      for (const extra of [
        { language: 'zh' },
        { emotion: 'happy' },
        { format: 'pcm', sampleRate: 24000 },
      ] as const)
        assert.throws(
          () =>
            speechPlan(
              conn,
              model,
              '',
              { model: model.alias, input: 'x', voice, ...extra },
              stream,
            ),
          { status: 422 },
        );
    }
  }
});

test('only explicit alignment on the four Plus system voices asks for SSE timestamps', () => {
  const upstream = 'qwen-audio-3.1-tts-plus';
  const plus = { ...create('Qwen TTS', upstream), voices: ['kept-custom'] };
  const body = {model:plus.alias,input:'一，二。三，四。',format:'wav',sampleRate:16000,
    alignment:{granularity:'character'}} as const;
  for (const voice of ['longanlingxin_v3.1','longanhuan_v3.1','longanfengyue_v3.1','xunanchuan_v3.1']) {
    const options = alignmentOptions(plus,voice)!;
    for (const {format,sampleRates} of options.formats) for (const sampleRate of sampleRates) {
      const req = speechPlan(conn,plus,'',{...body,voice,format,sampleRate});
      assert.equal(req.headers['X-DashScope-SSE'],'enable');
      assert.deepEqual(JSON.parse(JSON.stringify(req.body.input)),{
        text:body.input,voice,format:'wav',sample_rate:sampleRate,word_timestamp_enabled:true,
      });
    }
    assert.throws(()=>speechPlan(conn,plus,'',{...body,voice},true),{status:400});
    for (const stream of [true,false]) {
      const req = speechPlan(conn,plus,'',{model:plus.alias,input:'一',voice},stream);
      assert(!('word_timestamp_enabled' in req.body.input));
    }
  }
  for (const m of [plus,create('Qwen TTS','qwen-audio-3.1-tts-flash'),create('OpenAI Speech',upstream)]) {
    const voice = m===plus?'kept-custom':'xunanchuan_v3.1';
    assert.equal(alignmentOptions(m,voice),undefined);
    assert.throws(()=>speechPlan(conn,m,'',{...body,voice}),{status:422});
  }
  assert.throws(()=>new PcmStream(16000).feed(Buffer.alloc(32*1024*1024+1)),{code:'LIMIT'});
});

test('PCM excludes padded metadata on both sides and handles every split including half samples', () => {
  const header = Buffer.from(
    '524946460000000057415645666d74201000000001000100c05d000080bb000002001000',
    'hex',
  );
  const junk = Buffer.from('4a554e4b03000000abcd1200', 'hex');
  const samples = Buffer.from('0100feff0080ff7f', 'hex');
  const wav = Buffer.concat([header, junk, Buffer.from('6461746108000000', 'hex'), samples, junk]);
  wav.writeUInt32LE(wav.length - 8, 4);
  const product = audioProduct(wav, 24000, true);
  assert.deepEqual(product.bytes, samples);
  assert.equal(product.metadata.durationMs, 4000 / 24000);
  for (let split = 0; split <= wav.length; split++) {
    const parser = new PcmStream(24000);
    const a = parser.feed(wav.subarray(0, split));
    assert.equal(a.length % 2, 0);
    assert.deepEqual(Buffer.concat([a, parser.feed(wav.subarray(split), true)]), samples);
  }
  const infinite = Buffer.concat([header, Buffer.from('646174619bffff7f', 'hex'), samples]);
  infinite.writeUInt32LE(0x7fffffbf, 4);
  for (const valid of [wav, infinite]) {
    const parser = new PcmStream(24000);
    const chunks = [...valid].map((x) => parser.feed(Buffer.of(x)));
    assert.deepEqual(Buffer.concat(chunks), samples);
    parser.feed(Buffer.alloc(0), true);
    for (const index of [0, 4, 8, 16, 20, 22, 24, 28, 32, 34, valid === wav ? 52 : 40]) {
      const invalid = Buffer.from(valid);
      invalid[index]++;
      assert.throws(() => new PcmStream(24000).feed(invalid, true), { code: 'FORMAT' });
    }
    assert.throws(() => new PcmStream(24000).feed(valid.subarray(0, -1), true), { code: 'FORMAT' });
  }
  const stereo = Buffer.from(wav);
  stereo.writeUInt16LE(2, 22);
  stereo.writeUInt16LE(4, 32);
  stereo.writeUInt32LE(96000, 28);
  assert.equal(audioProduct(stereo).metadata.channels, 2);
  assert.throws(() => audioProduct(stereo, 24000, true), { code: 'FORMAT' });
});

test('PCM stream rejects split nested WAV, ID3 and MP3 before emitting, retaining short real samples', () => {
  const header = Buffer.from(
    '52494646bfffff7f57415645666d74201000000001000100c05d000080bb000002001000646174619bffff7f',
    'hex',
  );
  const frame = Buffer.alloc(192);
  frame.set([0xff, 0xf3, 0x84, 0xc0]);
  const inner = qwenDownload(
    'qwen-audio-3.1-tts-plus',
    Buffer.concat([header, Buffer.of(0, 0)]),
    true,
  );
  for (const invalid of [
    inner,
    Buffer.from('49443304000000000000', 'hex'),
    frame,
    Buffer.concat([frame, frame]),
  ]) {
    for (let split = 0; split <= invalid.length; split++) {
      const parser = new PcmStream(24000);
      parser.feed(header);
      assert.throws(
        () => {
          assert.equal(parser.feed(invalid.subarray(0, split)).length, 0);
          parser.feed(invalid.subarray(split), true);
        },
        { code: 'FORMAT' },
      );
    }
  }
  for (const valid of [
    Buffer.from('RI'),
    Buffer.from('ID'),
    Buffer.of(255, 255),
    frame.subarray(0, 6),
  ]) {
    const parser = new PcmStream(24000);
    parser.feed(header);
    const chunks = Array.from(valid, (byte) => parser.feed(Buffer.of(byte)));
    chunks.push(parser.feed(Buffer.alloc(0), true));
    assert.deepEqual(Buffer.concat(chunks), valid);
  }
});
