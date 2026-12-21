import { bind } from './purposes.ts';
import { expected, logFor } from './diagnostics.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import {
  createGateway,
  type AlignedSpeech,
  type SpeechAlignedInput,
} from '../../packages/sdk/index.ts';
import { consumer } from '../sdk-consumer.ts';
import { api, matches } from '../unit/public-contract.ts';
import { sql } from './legacy-fixture.ts';
import {
  baseURL,
  key,
  marked,
  mock,
  request,
  speech,
  stats,
  usage,
  verifiedView,
} from './public-helpers.ts';
import { accepted } from './speech-controls.ts';
import { edit } from './verification.ts';
import { beforeAcceptance, guardCases, rejectChat, waitUntil } from './vision.ts';

const sdk = createGateway(baseURL);
const view = '/v1/models?view=alignment';
const body = {
  input: '一，二。三，四。',
  voice: 'xunanchuan_v3.1',
  language: 'zh',
  emotion: 'happy',
  speed: 1.2,
  format: 'pcm',
  sampleRate: 24000,
  alignment: { granularity: 'character' },
} as const;
const catalog = async () => (await sdk.alignmentCatalog()).data;
const sample = async (format = 'pcm') =>
  (await catalog()).verification.find((s) => s.conditions.format === format)!;
const binary = async () => [await verifiedView(), (await sdk.speechCatalog()).data];
const state = async () => [
  await stats(),
  await usage(),
  await binary(),
  await catalog(),
  sql('select count(*) from calls'),
];

export async function unsupportedAlignment(status: string) {
  const before = await state();
  const { operations, verification } = await catalog();
  assert.equal(operations[0].status, status);
  assert.deepEqual(operations[0].voices, []);
  assert.deepEqual(verification, []);
  await marked(speech, body, 422);
  assert.deepEqual(await state(), before);
}

async function preflight() {
  const before = await state();
  for (const headers of [
    { Authorization: 'old' },
    { Origin: mock },
    { 'Sec-Fetch-Site': 'cross-site' },
  ] as Record<string, string>[]) {
    const res = await fetch(baseURL + view, { headers });
    assert.equal(res.status, 403);
    assert(!JSON.stringify(await res.json()).includes('voices'));
  }
  await guardCases(body, speech);
  await rejectChat(body, { 'X-Studio-Target': 'bad' }, 400, speech);
  for (const fields of [
    { model: 'bad' },
    { owner: 'studio' },
    { project: 'other' },
    { targetRef: 'bad' },
    { input: ' ' },
    { alignment: {} },
    { alignment: null },
    { alignment: { granularity: 'word' } },
    { alignment: { granularity: 'character', url: 'bad' } },
    { voice: undefined },
    { format: undefined },
    { sampleRate: undefined },
    { input: undefined },
    { sampleRate: 48001 },
    { format: 'ogg' },
    { speed: 2.1 },
    { volume: -1 },
    { pitch: 0 },
    { language: 'invalid' },
    { instructions: '冲突' },
    { audio: 'AAAA' },
    { url: 'https://example.org/audio.wav' },
  ])
    await marked(speech, { ...body, ...fields }, 400);
  const upload = new FormData();
  upload.set('file', new File(['test'], 'voice.wav'));
  await marked(speech, upload, 400);
  await marked(speech + '/stream', body, 400);
  for (const path of ['/studio/audio/speech', '/studio/audio/speech/stream'])
    await rejectChat(
      {
        input: body.input,
        model: 'qwen-audio-3.1-tts-plus',
        voice: body.voice,
        alignment: body.alignment,
        format: 'wav',
        sampleRate: 16000,
      },
      { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' },
      400,
      path,
    );
  for (const fields of [{ voice: 'unknown' }, { sampleRate: 9000 }])
    await marked(speech, { ...body, ...fields }, 422);
  const badFormat = await request(speech, { ...body, format: 'mp3' }, 422, undefined, true, 'validation');
  assert.equal(badFormat.code, 'FORMAT');
  await beforeAcceptance(body, speech);
  assert.deepEqual(await state(), before);
}

function checkSamples(result: AlignedSpeech, input: SpeechAlignedInput) {
  const { audio, alignment, durationMs } = result;
  const data = Buffer.from(audio.base64, 'base64');
  assert.equal(data.toString('base64'), audio.base64);
  assert.equal(audio.format, input.format);
  assert.equal(audio.codec, 'pcm_s16le');
  assert.equal(audio.channels, 1);
  assert.equal(audio.sampleRate, input.sampleRate);
  assert.equal(audio.source, input.format === 'wav' ? 'native' : 'unwrapped');
  if (audio.format === 'wav') {
    assert.equal(data.toString('ascii', 0, 4), 'RIFF');
    assert.equal(data.readUInt32LE(4), data.length - 8);
    assert.equal(data.readUInt32LE(24), audio.sampleRate);
    assert.equal(data.readUInt32LE(40), data.length - 44);
  }
  const samples = audio.format === 'wav' ? data.subarray(44) : data;
  assert.equal(samples.length, 2 * input.sampleRate);
  assert.equal(durationMs, 1000);
  assert.equal(alignment.source, 'provider');
  assert.equal(alignment.granularity, 'character');
  const { characters } = alignment;
  assert.deepEqual(
    characters.map((c) => c.text),
    ['一', '二。', '三', '四。'],
  );
  // 从返回的实际 PCM 扫描每个跃迁，最后非零样本的下一位置为右开边界。
  const edges: number[] = [];
  let sounding = false;
  for (let i = 0; i < samples.length; i += 2) {
    const on = samples.readInt16LE(i) !== 0;
    if (sounding !== on) edges.push(i / 2);
    sounding = on;
  }
  assert.equal(edges.length, 8);
  assert(edges[0] > 0 && edges[7] < input.sampleRate);
  const times = characters.flatMap((c) => [c.startMs, c.endMs]);
  const errors = edges.map((n, i) => Math.abs((n * 1000) / input.sampleRate - times[i]));
  assert(Math.max(...errors) <= 1);
  return Math.max(...errors);
}

async function compare() {
  const data = await catalog();
  assert.deepEqual(data, await request(view));
  assert(matches(api.components.schemas.AlignmentCatalog, data));
  const [op] = data.operations;
  assert.equal(op.status, 'callable');
  assert.equal(op.operation, 'speech_alignment');
  assert.deepEqual(op.voices.map((v) => v.voice).sort(), [
    'longanfengyue_v3.1',
    'longanhuan_v3.1',
    'longanlingxin_v3.1',
    'xunanchuan_v3.1',
  ]);
  assert(data.verification.every((s) => s.status === 'unverified'));
  const regular = (await sdk.speechCatalog()).data.operations.find(
    (o) => o.operation === 'speech',
  )!;
  const choice = op.voices.find((v) => v.voice === body.voice)!;
  assert.deepEqual(choice.granularities, ['character']);
  assert.equal(choice.source, 'provider');
  assert.deepEqual(choice.formats.map((f) => f.format).sort(), ['pcm', 'wav']);
  assert.deepEqual(choice.languages, regular.voices.find((v) => v.voice === body.voice)!.languages);
  let worst = 0;
  for (const { format, sampleRates, sampleRateRequired } of choice.formats)
    for (const sampleRate of [16000, 24000])
      for (const speed of [0.8, 1.2]) {
        assert(sampleRateRequired && sampleRates.includes(sampleRate));
        const input = { ...body, voice: choice.voice, format, sampleRate, speed };
        const previous = await sample(format);
        let direct: AlignedSpeech;
        await accepted(
          async () => {
            direct = await request(speech, input);
            worst = Math.max(worst, checkSamples(direct, input));
          },
          false,
          0,
          11,
        );
        assert.deepEqual(await sample(format), previous);
        await accepted(
          async () => {
            const response = await sdk.speechAligned(input, { verify: true });
            assert.equal(response.contentType, 'application/json');
            assert.deepEqual(response.data, direct);
            assert.equal(
              sql(
                "select count(*) from calls where source='speech' and request='" +
                  response.xRequestId +
                  "'",
              ),
              '1',
            );
          },
          false,
          0,
          11,
        );
        const s = await sample(format);
        assert(s.status === 'verified' && s.source === 'mock');
        assert.deepEqual(s.conditions, {
          format,
          sampleRate,
          voice: body.voice,
          granularity: 'character',
        });
      }
  console.log('PASS alignment 16/24 kHz x 0.8/1.2 x WAV/PCM, max absolute ms', worst);
  const { cwd, dispose } = consumer();
  try {
    for (const file of ['examples/direct.ts', 'examples/sdk.ts'])
      await accepted(
        async () => {
          const out = execFileSync(process.execPath, [file, baseURL, 'alignment'], {
            cwd,
            encoding: 'utf8',
            timeout: 35000,
          });
          assert.match(out, /provider unwrapped 24000 samples 1000 ms/);
        },
        false,
        0,
        11,
      );
  } finally {
    dispose();
  }
}

async function failures() {
  const wav = await sample('wav');
  for (const [input, code, tokens] of [
    ['pcm-auth', 'REJECTED', 7],
    ['pcm-reject', 'REJECTED', 7],
    ['pcm-json', 'REJECTED', 7],
    ['pcm-timeout', 'TRANSPORT', undefined],
    ['align-cut', 'TRANSPORT', 4],
    ['align-missing-stop', 'INCOMPLETE', 4],
    ['align-error', 'REJECTED', 11],
    ['align-empty', 'FORMAT', 11],
    ['align-format', 'FORMAT', 4],
    ['align-rate', 'FORMAT', 4],
    ['align-odd', 'FORMAT', 11],
    ['align-nested', 'FORMAT', 4],
    ['align-mixed', 'FORMAT', 4],
    ['align-empty-block', 'FORMAT', 4],
    ['align-header-only', 'FORMAT', 11],
    ['align-second-file', 'FORMAT', 11],
    ['align-overrun', 'FORMAT', 11],
    ['align-missing', 'FORMAT', 4],
    ['align-blank', 'FORMAT', 4],
    ['align-zero', 'FORMAT', 4],
    ['align-order', 'FORMAT', 4],
    ['align-overlap', 'FORMAT', 4],
    ['align-conflict', 'FORMAT', 4],
    ['align-large', 'LIMIT', 4],
  ] as const) {
    await accepted(
      async () => {
        const err = await marked(speech, { ...body, input }, 502);
        assert.equal(err.code, code, input);
        assert(!('audio' in err || 'alignment' in err));
        assert(![key, input, 'http://mock'].some((k) => JSON.stringify(err).includes(k)));
        const log = sql(
          "select row_to_json(c) from calls c where request='" +
            err.requestId +
            "' and source='speech' and status='failed'",
        );
        assert(log && ![input, key, 'base64', 'characters'].some((k) => log.includes(k)));
        if (input === 'align-overrun') assert.deepEqual(JSON.parse(log).diagnostic, expected('result','received'));
      },
      true,
      0,
      tokens,
    );
    const s = await sample();
    assert(s.status === 'failed' && s.code === code);
    assert.deepEqual(await sample('wav'), wav);
  }
  assert(matches(api.components.schemas.AlignmentCatalog, await catalog()));
}

async function pending(mode: 'abort' | 'late' | 'changed') {
  const prior = await sample(),
    before = await stats();
  const ctrl = new AbortController();
  const call = sdk.speechAligned(
    { ...body, input: 'align-hold' },
    { verify: true, signal: ctrl.signal },
  );
  try {
    await waitUntil(async () => (await stats()).alignReady > (before.alignReady ?? 0));
    await wait(100);
    assert.deepEqual(await sample(), prior);
    if (mode === 'abort') {
      ctrl.abort();
      await assert.rejects(call, { kind: 'cancelled' });
      await waitUntil(async () => (await stats()).alignClosed > (before.alignClosed ?? 0));
    } else if (mode === 'late') {
      await marked(speech, { ...body, input: 'align-overrun' }, 502);
    } else await edit('qwen-audio-3.1-tts-plus', { timeout: 4 });
  } finally {
    await fetch(mock + '/finish-audio');
  }
  if (mode !== 'abort') await call;
  if (mode === 'late') assert.equal((await sample()).status, 'failed');
  else if (mode === 'changed') assert.equal((await sample()).status, 'stale');
  else assert.deepEqual(await sample(), prior);
}

export async function checkAlignment() {
  await preflight();
  const old = await binary();
  await compare();
  await accepted(() => pending('abort'), true, 0, 4);
  await pending('late');
  await failures();
  assert.deepEqual(await binary(), old);
  await pending('changed');
  const alias = 'qwen-audio-3.1-tts-plus';
  await bind('speech_alignment', alias);
  await edit(alias, {}, { primary: false });
  assert.equal((await catalog()).operations[0].alias, alias);
  const aligned = await sdk.speechAligned(body, { verify: true });
  assert.equal((await logFor(aligned.xRequestId!)).alias, alias);
  assert.equal((await sample()).status, 'verified');
  await edit(alias, {}, { primary: true });
  assert.equal((await sample()).status, 'verified');
  await bind('speech_alignment');
  console.log(
    'PASS alignment access, preflight, SSE integrity, accounting, cancellation and verification isolation',
  );
}
