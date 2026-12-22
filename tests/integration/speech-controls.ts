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
const stream = speech + '/stream';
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
const sample = async (path: string) =>
  (await read()).verification.find(
    (s) =>
      s.operation === (path === speech ? 'speech' : 'speech_stream') &&
      s.conditions.format === 'pcm',
  );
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
  for (const path of [speech, stream])
    for (const fields of [
      { language: 'en' },
      { emotion: 'sad' },
      { format: 'pcm', sampleRate: 24000 },
    ])
      await marked(path, { input: 'test', ...fields }, 422);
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
  for (const path of [speech, stream]) {
    await guardCases(pcm, path);
    await rejectChat(pcm, { 'X-Studio-Target': 'invalid' }, 400, path);
    for (const field of [
      { model: 'bad' },
      { owner: 'studio' },
      { project: 'bad' },
      { targetRef: 'x' },
      { unknown: true },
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
      await marked(path, { ...pcm, ...field }, 400);
    for (const field of [{ voice: 'other' }, { sampleRate: 9000 }])
      await marked(path, { ...pcm, ...field }, 422);
    for (const field of [
      { language: 'zh' },
      { emotion: 'sad' },
      { format: 'pcm', sampleRate: 16000 },
    ])
      await rejectChat(
        { input: 'test', model: 'qwen-audio-3.1-tts-plus', ...field },
        { 'X-Studio': '1', 'Sec-Fetch-Site': 'same-origin' },
        400,
        path.replace('/v1', '/studio'),
      );
    await beforeAcceptance(pcm, path);
  }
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
  for (const path of [speech, stream]) {
    const cases: [string, string, number | undefined, number][] = [
      ['pcm-auth', 'REJECTED', 7, 0],
      ['pcm-reject', 'REJECTED', 7, 0],
      ['pcm-timeout', 'TRANSPORT', undefined, 0],
    ];
    if (path === speech)
      cases.push(
        ['redirect-audio', 'REJECTED', undefined, 1],
        ['wrong-format', 'FORMAT', undefined, 1],
        ['wrong-rate', 'FORMAT', undefined, 1],
        ['unavailable', 'TRANSPORT', undefined, 2],
        ['partial', 'INCOMPLETE', undefined, 0],
      );
    else
      cases.push(
        ['pcm-json', 'REJECTED', 7, 0],
        ['pcm-empty', 'FORMAT', 11, 0],
        ['pcm-nested', 'FORMAT', 11, 0],
        ['pcm-rate', 'FORMAT', 4, 0],
        ['pcm-mp3', 'FORMAT', 4, 0],
      );
    for (const [input, code, tokens, downloads] of cases) {
      await accepted(
        async () => {
          const err = await marked(path, { ...pcm, input }, 502);
          assert.equal(err.code, code, input);
          const d = (await logFor(err.requestId)).diagnostic;
          const { metrics } = await metricFor(err.requestId);
          assert.equal(metrics.upstreamCalls, 1);
          assert.equal(metrics.downloads, downloads);
          assert.equal(metrics.firstAudioMs, null, input);
          if (downloads) assert.deepEqual(d, expected('result','received'));
          if (input === 'pcm-auth') assert.deepEqual(d, expected('upstream','rejected'));
          if (input === 'pcm-timeout') assert.deepEqual(d, expected('upstream','possible'));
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
      assert.equal((await sample(path))?.status, 'failed');
    }
  }
  for (const [input, code, tokens] of [
    ['pcm-half-stop', 'INCOMPLETE', 4],
    ['pcm-conflict', 'REJECTED', 12],
    ['pcm-error-done', 'REJECTED', 11],
    ['pcm-cut', 'TRANSPORT', 4],
    ['pcm-missing', 'INCOMPLETE', 4],
    ['pcm-error', 'REJECTED', 8],
  ] as const) {
    await accepted(
      async () => {
        const result = await sdk.speechStream({ ...pcm, input }, verify);
        assert.equal((await result.data.next()).value!.length, 12);
        await assert.rejects(result.data.next(), {
          kind: 'stream', details: { status: 200, xRequestId: result.xRequestId },
        });
        assert.equal(result.diagnostic, undefined);
        const row = await logFor(result.xRequestId!);
        const { metrics } = await metricFor(result.xRequestId!);
        assert.equal(metrics.outputAudioMs, 0.25);
        assert.notEqual(metrics.firstAudioMs, null);
        assert.equal(row.code, code);
        assert.equal(row.diagnostic.duplicateChargeRisk, true);
      },
      true,
      0,
      tokens,
    );
    const last = await sample(stream);
    assert(last?.status === 'failed' && last.code === code);
  }
}

// 五个在传输的请求占满全局提交队列，第六个只受理，不应等它们结束才释放。
async function cancelInQueue() {
  const count = (await stats())[route];
  const before = await usage();
  const prior = await sample(speech);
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
  assert.deepEqual(await sample(speech), prior);
}

async function cancellation() {
  for (const path of [speech, stream]) {
    const prior = await sample(path);
    for (const input of path === speech
      ? ['pcm-wait', 'unavailable']
      : ['pcm-wait', 'pcm-cancel']) {
      const counts = await stats();
      await accepted(
        async () => {
          const ctrl = new AbortController();
          const options = { ...verify, signal: ctrl.signal };
          const data = { ...pcm, input };
          if (input === 'pcm-cancel') {
            const result = await sdk.speechStream(data, options);
            await result.data.next();
            result.cancel();
            await assert.rejects(result.data.next(), { kind: 'cancelled' });
          } else {
            const pending =
              path === speech ? sdk.speech(data, options) : sdk.speechStream(data, options);
            await waitUntil(async () =>
              input === 'unavailable'
                ? (await stats()).downloads > counts.downloads
                : (await stats())[route] > counts[route],
            );
            ctrl.abort();
            await assert.rejects(pending, { kind: 'cancelled' });
          }
          if (input === 'unavailable') await wait(700);
          else await waitUntil(async () => (await stats()).pcmClosed > (counts.pcmClosed ?? 0));
        },
        true,
        input === 'unavailable' ? 1 : 0,
        input === 'pcm-cancel' ? 4 : undefined,
      );
      assert.deepEqual(await sample(path), prior);
    }
  }
}

export async function checkSpeechControls(expected: Buffer) {
  const catalog = await read();
  assert.deepEqual(catalog, await request(view));
  assert(matches(api.components.schemas.SpeechCatalog, catalog));
  for (const op of catalog.operations) {
    assert.equal(op.status, 'callable');
    assert.equal(op.voices.filter((v) => v.languages.length).length, 4);
    const selected = op.voices.find((v) => v.voice === pcm.voice)!;
    assert(
      selected.formats.some((f) => f.format === 'pcm' && f.sampleRates.includes(pcm.sampleRate)),
    );
    assert.equal(
      selected.formats.some((f) => f.format === 'wav'),
      op.operation === 'speech',
    );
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
  assert.deepEqual((await sample(speech))?.conditions, {
    format: 'pcm',
    voice: pcm.voice,
    sampleRate: 24000,
    language: 'zh',
    emotion: 'happy',
    instructions: false,
  });
  await accepted(
    async () => {
      const result = await sdk.speechStream({ ...pcm, input: 'pcm-early' }, verify);
      assert.equal(result.audio?.durationMs, undefined);
      assert.equal(result.audio?.codec, 'pcm_s16le');
      const first = (await result.data.next()).value!;
      assert.deepEqual(first, expected.subarray(0, 12));
      assert.equal((await sample(stream))?.status, 'unverified');
      await fetch(mock + '/finish-audio');
      const parts = [first];
      for await (const part of result.data) parts.push(part);
      assert.deepEqual(Buffer.concat(parts), expected);
    },
    false,
    0,
    11,
  );
  assert.equal((await sample(stream))?.status, 'verified');
  for (const path of [speech, stream]) {
    const direct = await request(path, pcm);
    assert.deepEqual(direct.bytes, expected);
  }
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
      for (const action of ['pcm', 'pcm-stream']) {
        const streaming = action === 'pcm-stream';
        await accepted(
          async () => {
            const result = execFileSync(process.execPath, [file, baseURL, action], {
              cwd,
              encoding: 'utf8',
              timeout: 35000,
            });
            assert.match(result, /unwrapped 24000 samples 1000 ms/);
            assert.equal(result.includes('first'), streaming);
          },
          false,
          streaming ? 0 : 1,
          streaming ? 11 : undefined,
        );
      }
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
    'PASS speech controls, PCM byte parity, live first sample, cancellation, errors, isolated verification and metering',
  );
}
