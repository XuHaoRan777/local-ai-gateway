import { expected, logFor, metricFor } from './diagnostics.ts';
import { execFileSync } from 'node:child_process';
import { consumer } from '../sdk-consumer.ts';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { createGateway } from '../../packages/sdk/index.ts';
import { api, matches } from '../unit/public-contract.ts';
import {
  baseURL,
  key,
  speech,
  mock,
  stats,
  request,
  usage,
  marked,
  verifiedView,
} from './public-helpers.ts';
import { guardCases, beforeAcceptance, rejectChat, waitUntil } from './vision.ts';
import { sql } from './legacy-fixture.ts';

const sdk = createGateway(baseURL);
const view = '/v1/models?view=speech';
const route = '/api/v1/services/audio/tts/SpeechSynthesizer';
const verify = { verify: true };
const pcm = {
  input: 'pcm-controls',
  voice: 'xunanchuan_v3.1',
  language: 'zh',
  emotion: 'happy',
  pitch: 0.8,
  volume: 0,
  speed: 1.2,
  format: 'pcm',
  sampleRate: 24000,
} as const;
const read = async () => (await sdk.speechCatalog()).data;
const sample = async () => (await read()).verification.find((s) => s.conditions.format === 'pcm');
const state = async () => [
  await stats(),
  await usage(),
  await verifiedView(),
  await read(),
  sql('select count(*) from calls'),
];

export async function unsupportedSpeech() {
  const before = await state();
  assert((await read()).operations.every((o) => o.voices.every((v) => !v.languages.length)));
  for (const fields of [
    { language: 'en' },
    { emotion: 'sad' },
    { format: 'pcm', sampleRate: 24000 },
  ])
    await marked(speech, { input: 'test', ...fields }, 422);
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
  await guardCases(pcm, speech);
  await rejectChat(pcm, { 'X-Studio-Target': 'invalid' }, 400, speech);
  for (const field of [
    { model: 'bad' },
    { owner: 'studio' },
    { project: 'bad' },
    { targetRef: 'x' },
    { unknown: true },
    { alignment: { granularity: 'character' } },
    { stream: true },
    { input: ' ' },
    { speed: 0.49 },
    { pitch: 2.1 },
    { volume: 101 },
    { language: 'fr' },
    { emotion: 'angry' },
    { instructions: 'x' },
    { instructions: ' ' },
    { format: 'ogg' },
    { sampleRate: undefined },
    { sampleRate: 50000 },
  ])
    await marked(speech, { ...pcm, ...field }, 400);
  for (const field of [{ voice: 'other' }, { sampleRate: 9000 }])
    await marked(speech, { ...pcm, ...field }, 422);
  for (const field of [
    { language: 'zh' },
    { alignment: { granularity: 'character' } },
    { stream: true },
    { emotion: 'sad' },
    { format: 'pcm', sampleRate: 16000 },
  ])
    await rejectChat(
      { input: 'test', model: 'qwen-audio-3.1-tts-plus', ...field },
      { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' },
      400,
      speech.replace('/v1', '/studio'),
    );
  await beforeAcceptance(pcm, speech);
  assert.deepEqual(await state(), before);
}
export async function accepted(
  run: () => Promise<void>,
  failed: boolean,
  downloads: number,
  tokens?: number,
) {
  const before = await stats(),
    prior = await usage();
  await run();
  await waitUntil(async () => !(await usage()).active);
  const after = await stats(),
    end = await usage();
  assert.equal(after[route], before[route] + 1);
  assert.equal(after.downloads, before.downloads + downloads);
  assert.equal(end.calls, prior.calls + 1);
  assert.equal(end.failed, prior.failed + Number(failed));
  assert.equal(Number(end.tokens) - Number(prior.tokens), tokens ?? 0);
  assert.equal(end.reported, prior.reported + Number(tokens !== undefined));
  assert(!after.leaked && !after.unsafeDownloads);
}
async function failures() {
  const cases: [string, string, number | undefined, number][] = [
    ['pcm-auth', 'REJECTED', 7, 0],
    ['pcm-reject', 'REJECTED', 7, 0],
    ['pcm-timeout', 'TRANSPORT', undefined, 0],
    ['redirect-audio', 'REJECTED', undefined, 1],
    ['wrong-format', 'FORMAT', undefined, 1],
    ['wrong-rate', 'FORMAT', undefined, 1],
    ['unavailable', 'TRANSPORT', undefined, 2],
    ['partial', 'INCOMPLETE', undefined, 0],
  ];
  for (const [input, code, tokens, downloads] of cases) {
    await accepted(
      async () => {
        const err = await marked(speech, { ...pcm, input }, 502);
        assert.equal(err.code, code, input);
        const d = (await logFor(err.requestId)).diagnostic;
        const { metrics } = await metricFor(err.requestId);
        assert.equal(metrics.upstreamCalls, 1);
        assert.equal(metrics.downloads, downloads);
        assert.equal(metrics.firstAudioMs, null, input);
        if (downloads) assert.deepEqual(d, expected('result', 'received'));
        if (input === 'pcm-auth') assert.deepEqual(d, expected('upstream', 'rejected'));
        if (input === 'pcm-timeout') assert.deepEqual(d, expected('upstream', 'possible'));
        assert(![input, key, 'http://mock'].some((x) => JSON.stringify(err).includes(x)));
        assert.equal(
          sql(
            "select count(*) from calls where request='" +
              err.requestId +
              "' and source='speech' and status='failed'",
          ),
          '1',
        );
      },
      true,
      downloads,
      tokens,
    );
    assert.equal((await sample())?.status, 'failed');
  }
}

// 五个在传输的请求占满全局提交队列，第六个只受理，不应等它们结束才释放。
async function cancelInQueue() {
  const count = (await stats())[route];
  const before = await usage();
  const prior = await sample();
  const active = new AbortController();
  const queued = new AbortController();
  const run = (signal: AbortSignal) =>
    assert.rejects(sdk.speech({ ...pcm, input: 'pcm-wait' }, { verify: true, signal }), {
      kind: 'cancelled',
    });
  const pending = Array.from({ length: 5 }, () => run(active.signal));
  try {
    await waitUntil(async () => (await stats())[route] === count + 5);
    pending.push(run(queued.signal));
    await waitUntil(async () => (await usage()).active === 6);
    queued.abort();
    await waitUntil(async () => (await usage()).active === 5);
    assert.equal((await stats())[route], count + 5);
  } finally {
    active.abort();
    queued.abort();
    await Promise.all(pending);
  }
  await waitUntil(async () => !(await usage()).active);
  assert.equal((await stats())[route], count + 5);
  const after = await usage();
  assert.equal(after.failed, before.failed + 6);
  assert.equal(after.calls, before.calls + 6);
  assert.deepEqual(await sample(), prior);
}

async function cancellation() {
  const prior = await sample();
  for (const input of ['pcm-wait', 'unavailable']) {
    const counts = await stats();
    await accepted(
      async () => {
        const ctrl = new AbortController();
        const options = { ...verify, signal: ctrl.signal };
        const data = { ...pcm, input };
        const pending = sdk.speech(data, options);
        await waitUntil(async () =>
          input === 'unavailable'
            ? (await stats()).downloads > counts.downloads
            : (await stats())[route] > counts[route],
        );
        ctrl.abort();
        await assert.rejects(pending, { kind: 'cancelled' });
        if (input === 'unavailable') await wait(700);
        else await waitUntil(async () => (await stats()).pcmClosed > (counts.pcmClosed ?? 0));
      },
      true,
      input === 'unavailable' ? 1 : 0,
    );
    assert.deepEqual(await sample(), prior);
  }
}

export async function checkSpeechControls(expected: Buffer) {
  const catalog = await read();
  assert.deepEqual(catalog, await request(view));
  assert(matches(api.components.schemas.SpeechCatalog, catalog));
  assert.deepEqual(
    catalog.operations.map((o) => o.operation),
    ['speech'],
  );
  for (const op of catalog.operations) {
    assert.equal(op.status, 'callable');
    assert.equal(op.voices.filter((v) => v.languages.length).length, 4);
    const selected = op.voices.find((v) => v.voice === pcm.voice)!;
    assert(
      selected.formats.some((f) => f.format === 'pcm' && f.sampleRates.includes(pcm.sampleRate)),
    );
    assert(selected.formats.some((f) => f.format === 'wav'));
  }
  await preflight();
  const old = await verifiedView();
  await accepted(
    async () => {
      const result = await sdk.speech(pcm, verify);
      assert.equal(result.contentType, 'application/octet-stream');
      const { metrics } = await metricFor(result.xRequestId!);
      assert.equal(metrics.outputAudioMs, 1000);
      assert.equal(metrics.downloads, 1);
      assert.notEqual(metrics.firstAudioMs, null);
      assert.deepEqual(result.audio, {
        format: 'pcm',
        channels: 1,
        sampleRate: 24000,
        codec: 'pcm_s16le',
        source: 'unwrapped',
        durationMs: 1000,
      });
      assert.deepEqual(result.data, expected);
      assert.equal(
        sql(
          "select count(*) from calls where request='" +
            result.xRequestId +
            "' and source='speech' and units='{}'",
        ),
        '1',
      );
    },
    false,
    1,
  );
  assert.deepEqual((await sample())?.conditions, {
    format: 'pcm',
    voice: pcm.voice,
    sampleRate: 24000,
    language: 'zh',
    emotion: 'happy',
    instructions: false,
  });
  const direct = await request(speech, pcm);
  assert.deepEqual(direct.bytes, expected);
  const mp3 = await sdk.speech(
    { input: 'test', format: 'mp3', language: 'en', sampleRate: 16000 },
    verify,
  );
  assert.equal(mp3.audio?.durationMs, (40 * 576 * 1000) / 16000);
  assert.equal(mp3.audio?.sampleRate, 16000);
  const wav = await sdk.speech({ input: 'test', emotion: 'sad' }, verify);
  assert.equal(wav.audio?.format, 'wav');
  assert.equal(wav.audio?.source, 'native');
  assert(matches(api.components.schemas.SpeechCatalog, await read()));
  const { cwd, dispose } = consumer();
  try {
    for (const file of ['examples/direct.ts', 'examples/sdk.ts']) {
      await accepted(
        async () => {
          const result = execFileSync(process.execPath, [file, baseURL, 'pcm'], {
            cwd,
            encoding: 'utf8',
            timeout: 35000,
          });
          assert.match(result, /unwrapped 24000 samples 1000 ms/);
        },
        false,
        1,
      );
    }
  } finally {
    dispose();
  }
  await cancellation();
  await cancelInQueue();
  await failures();
  assert.deepEqual(await verifiedView(), old);
  assert(matches(api.components.schemas.SpeechCatalog, await read()));
  console.log(
    'PASS speech controls, PCM byte parity, cancellation, errors, isolated verification and metering',
  );
}
