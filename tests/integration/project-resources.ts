import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import sharp from 'sharp';
import { createGateway, GatewayError } from '../../packages/sdk/index.ts';
import { baseURL, chat, images, edits, mock, speech, stats } from './public-helpers.ts';
import { blocked, send, snapshot, type Headers } from './project-fixture.ts';
import { waitUntil } from './vision.ts';
import { sql } from './legacy-fixture.ts';

export const image = async () =>
  new File(
    [
      Uint8Array.from(
        await sharp({
          create: { width: 320, height: 200, channels: 3, background: 'blue' },
        })
          .png()
          .toBuffer(),
      ),
    ],
    'sample.png',
  );
export const file = async (flag = 'BASE') => {
  const wav = Buffer.from(await (await fetch(mock + '/voice.wav')).arrayBuffer());
  wav.write(flag, wav.length - 4);
  return new File([Uint8Array.from(wav)], 'voice.wav');
};
export const body = (content = 'project-sample') => ({
  messages: [{ role: 'user' as const, content }],
});
export const job = async (a: Headers, id: string) => {
  for (let i = 0; i < 110; i++) {
    const j = await send('/v1/jobs/' + id + '?view=output', 200, a);
    if (!['queued', 'submitting', 'running'].includes(j.status)) return j;
    await wait(100);
  }
  assert.fail('image job timed out');
};
export const sdk = (token: string) => createGateway(baseURL, { projectToken: token });

export async function resources(
  a: Headers,
  b: Headers,
  user: Headers,
  token: string,
  local: string,
  select: (same: boolean) => Promise<void>,
) {
  const client = sdk(token);
  const photo = await image();
  const form = new FormData();
  form.set('file', photo);
  const own = (await client.upload(photo)).data.assetId;
  const other = (await send('/v1/assets', 201, b, form)).assetId;
  const studio = (await send('/studio/assets', 201, user, form)).assetId;
  const edit = (id: string) => ({
    prompt: 'output-alpha',
    referenceAssetIds: [id],
    output: { preserveAlpha: true },
  });
  const vision = (id: string) => ({
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image_asset', assetId: id },
          { type: 'text', text: 'one' },
        ],
      },
      { role: 'assistant', content: 'ok' },
      {
        role: 'user',
        content: [
          { type: 'image_asset', assetId: own },
          { type: 'text', text: 'two' },
        ],
      },
    ],
  });
  const detect = (assetId: string) => ({
    assetId,
    mode: 'subject',
    source: 'vision_estimate',
  });
  const before = await snapshot();
  const rejectForeign = async (id: string) => {
    await send(edits, 404, a, edit(id));
    await send(chat, 404, a, vision(id));
    await send('/v1/images/detections', 404, a, detect(id));
    for (const suffix of ['/content', '/thumb', '/content?download=1'])
      await send('/v1/assets/' + id + suffix, 404, a);
  };
  for (const id of [other, studio, local]) await rejectForeign(id);
  await select(true);
  await rejectForeign(other);
  await select(false);
  await send('/studio/assets/' + own + '/content', 404, user);
  await send('/studio/assets/' + own, 404, user, undefined, 'DELETE');
  await send(chat, 400, a, { ...body(), model: 'project-chat' });
  await send(chat, 400, a, { ...body(), owner: 'studio' });
  await send(chat, 403, a, body(token));
  assert.deepEqual(await snapshot(), before);
  await send(chat, 200, a, vision(own));
  await send('/v1/images/detections', 200, a, detect(own));
  assert((await client.content(own)).data.byteLength && (await client.thumb(own)).data.byteLength);
  const alpha = await sharp(Buffer.from([0, 0, 0, 0, 1, 2, 3, 128, 7, 8, 9, 255]), {
    raw: { width: 3, height: 1, channels: 4 },
  })
    .png()
    .toBuffer();
  const ref = (await client.upload(new File([Uint8Array.from(alpha)], 'ref.png'))).data.assetId;
  const key = randomUUID();
  const input = edit(ref);
  const submitted = await Promise.all(
    Array.from({ length: 5 }, () => client.edit(input, { idempotencyKey: key, verify: true })),
  );
  const one = submitted[0];
  assert(one.originalRequestId);
  assert(
    submitted.every(
      (v) => v.data.jobId === one.data.jobId && v.originalRequestId === one.originalRequestId,
    ),
  );
  const result = await job(a, one.data.jobId);
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(result.reports[0].violations, []);
  const id = result.results[0];
  const out = '/v1/assets/' + id;
  for (const suffix of ['/content', '/thumb', '/content?download=1']) {
    assert((await send(out + suffix, 200, a)).length > 0);
    await send(out + suffix, 404, b);
  }
  for (const suffix of ['', '?view=output'])
    await send('/v1/jobs/' + one.data.jobId + suffix, 404, b);
  const hdr = { 'Idempotency-Key': key };
  await send(images, 409, { ...a, ...hdr }, { prompt: 'other' });
  await send(edits, 409, { ...a, ...hdr }, { ...input, prompt: 'other' });
  const independent = await send(images, 202, { ...b, ...hdr }, { prompt: 'other' });
  assert.notEqual(independent.jobId, one.data.jobId);
  await job(b, independent.jobId);
  const sid = await send('/studio/jobs/' + one.data.jobId, 404, user);
  assert.notEqual(sid.requestId, one.originalRequestId);
  const key2 = client.createTranscriptionKey();
  const recording = await file();
  const created = await client.submitTranscription(recording, key2);
  const credential = { 'X-Transcription-Key': key2 };
  const long = '/v1/audio/transcription-jobs';
  await send(long, 404, { ...b, ...credential });
  await send(long + '/cancel', 404, { ...b, ...credential }, undefined, 'POST');
  await send(long, 400, a);
  const repeat = await client.submitTranscription(recording, key2);
  assert.equal(repeat.data.requestId, created.data.requestId);
  await assert.rejects(
    client.submitTranscription(await file('FAIL'), key2),
    (e) => e instanceof GatewayError && e.details.status === 409,
  );
  const upload = new FormData();
  upload.set('file', recording);
  const separate = await send(long, 202, { ...b, ...credential }, upload);
  assert.notEqual(separate.requestId, created.data.requestId);
  await waitUntil(async () => (await client.getTranscription(key2)).data.status === 'succeeded');
  await client.cancelTranscription(key2);
  console.log(
    'PASS projects own upload, full image, thumbnail, download, mixed vision, detection, alpha and independent job keys',
  );
  return {
    key,
    key2,
    input,
    id: one.data.jobId,
    request: one.originalRequestId,
    own,
  };
}

export async function delayedUpload(a: Headers, pauseAndRestore: () => Promise<void>) {
  const f = new FormData();
  f.set('file', await image());
  const data = new Response(f);
  const bytes = Buffer.from(await data.arrayBuffer());
  const req = request(baseURL + '/v1/assets', {
    method: 'POST',
    headers: {
      ...a,
      'Content-Type': data.headers.get('content-type')!,
      'Content-Length': bytes.length,
    },
  });
  const status = new Promise<number>((resolve, reject) => {
    req.on('response', (res) => {
      res.resume();
      resolve(res.statusCode!);
    });
    req.on('error', reject);
  });
  req.write(bytes.subarray(0, -12));
  await wait(120);
  await pauseAndRestore();
  req.end(bytes.subarray(-12));
  assert.equal(await status, 403);
  await blocked('assets', () => send('/v1/assets', 403, a, f), pauseAndRestore);
  await blocked('calls', () => send(chat, 403, a, body()), pauseAndRestore);
  await blocked('calls', () => send(images, 403, a, { prompt: 'never' }), pauseAndRestore);
}

export async function accepted(a: Headers, token: string, revoke: () => Promise<void>) {
  // 长录音返回 202 时模拟厂商可能还没收到文件。必须在提交前计数，连同同步转写共两次。
  const before = await stats();
  const client = sdk(token);
  const key = client.createTranscriptionKey();
  await client.submitTranscription(await file('HOLD'), key);
  const requests = [
    [chat, body('vision-delay')],
    [chat, { ...body('sse-delay'), stream: true }],
    [speech, { input: 'verify-delayed' }],
    [speech + '/stream', { input: 'verify-delayed' }],
    [
      '/v1/images/detections',
      {
        assetId: (await send('/v1/assets', 201, a, await photoForm())).assetId,
        mode: 'target',
        target: 'vision-delay',
        source: 'vision_estimate',
      },
    ],
    ['/v1/audio/transcriptions', await audioForm()],
  ] as const;
  const promises = requests.map(([url, data]) => send(url, 200, a, data));
  const results = Promise.all(promises);
  const delta = (counts: Record<string, number>) =>
    [chat, speech, '/v1/audio/transcriptions'].map((url) => counts[url] - (before[url] ?? 0));
  const expected = [3, 2, 2];
  const arrived = waitUntil(async () => {
    const sent = delta(await stats());
    return sent.every((count, i) => count === expected[i]);
  });
  await Promise.race([arrived, results.then(() => arrived)]);
  await revoke();
  const values = await results;
  assert.match(values[1].toString(), /"done"/);
  assert(values[2].length && values[3].length);
  assert.equal(values[4].objects.length, 1);
  assert(values[5].text);
  assert.deepEqual(delta(await stats()), expected);
  await waitUntil(
    async () =>
      sql("select count(*) from calls where owner like 'project:%' and status='active'") === '0',
  );
  return key;
}

async function photoForm() {
  const form = new FormData();
  form.set('file', await image());
  return form;
}
async function audioForm() {
  const form = new FormData();
  form.set('file', await file('HOLD'));
  return form;
}
