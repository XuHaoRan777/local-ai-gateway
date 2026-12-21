import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { Fault } from '@gateway/ai-core';
import {
  recordingDigest,
  TranscriptionJobs,
} from '../../apps/api/src/modules/speech/transcription-jobs.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((success, failure) => {
    resolve = success;
    reject = failure;
  });
  return { promise, resolve, reject };
}

const ok = async () => ({ text: '文字' });
const work = async () => ({ run: ok, release() {}, async settle() {} });
const missing = { code: 'NOT_FOUND', status: 404 };
const busy = { code: 'BUSY', status: 429 };

test('input equality uses the file, actual keywords, implied segment and language defaults', () => {
  const wav = Buffer.from('sample');
  const digest = (v?: Parameters<typeof recordingDigest>[1]) => recordingDigest(wav, v);
  assert.notEqual(digest(), digest({ language: 'auto' }));
  assert.notEqual(digest(), recordingDigest(Buffer.from('different')));
  assert.notEqual(digest({ keywords: ['一', '二'] }), digest({ keywords: ['二', '一'] }));
  assert.notEqual(digest({ punctuation: false, language: 'en' }), digest({ language: 'en' }));
  assert.equal(
    digest({ subtitle: 'srt' }),
    digest({ language: 'auto', timestamps: 'segment', subtitle: 'srt' }),
  );
  assert.equal(digest({ diarization: true }), digest({ timestamps: 'segment', diarization: true }));
});

test('all terminal states start a fixed 600 seconds after settlement and are actively removed', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const jobs = new TranscriptionJobs();
  const run = deferred<{ text: string }>();
  const delayed = async () => ({ ...(await work()), run: () => run.promise });
  await jobs.submit('cancel', 'a', 'one', delayed);
  await jobs.submit('success', 'b', 'two', delayed);
  await jobs.submit('fail', 'c', 'three', async () => ({
    ...(await work()),
    run: async () => {
      await run.promise;
      throw new Fault('无效', 502, 'FORMAT');
    },
  }));
  t.mock.timers.tick(700000);
  const cancel = jobs.cancel('cancel');
  run.resolve({ text: '完成' });
  await cancel;
  await turn();
  assert.equal(jobs.get('cancel').status, 'cancelled');
  assert.equal(jobs.get('fail').status, 'failed');
  const success = jobs.get('success');
  assert(success.status === 'succeeded');
  assert.equal(Date.parse(success.expiresAt), Date.now() + 600000);
  t.mock.timers.tick(599999);
  assert.equal((await jobs.submit('success', 'b', 'new', work)).requestId, 'two');
  assert.deepEqual(jobs.get('success'), success);
  assert.equal((await jobs.cancel('fail')).status, 'failed');
  assert.equal((await jobs.cancel('cancel')).status, 'cancelled');
  t.mock.timers.tick(1);
  assert.equal(jobs['entries'].size, 0);
  for (const id of ['success', 'cancel', 'fail', 'unknown']) {
    assert.throws(() => jobs.get(id), missing);
    await assert.rejects(jobs.cancel(id), missing);
  }
});

test('capacity never evicts a live result, a delayed timer cannot extend or remove a reused key', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1 });
  const jobs = new TranscriptionJobs();
  for (let i = 0; i < 64; i++) {
    await jobs.submit(String(i), 'input', 'first', work);
    await turn();
  }
  await assert.rejects(jobs.submit('extra', 'x', 'new', work), busy);
  assert.equal((await jobs.submit('0', 'input', 'ignored', work)).requestId, 'first');
  await assert.rejects(jobs.submit('0', 'other', 'new', work), { status: 409 });
  assert.equal(jobs.get('0').status, 'succeeded');
  t.mock.timers.setTime(600001);
  assert.throws(() => jobs.get('0'), missing);
  await assert.rejects(jobs.cancel('1'), missing);
  await jobs.submit('2', 'different', 'second', work);
  await turn();
  t.mock.timers.tick(1);
  assert.equal(jobs.get('2').requestId, 'second');
  await jobs.submit('extra', 'x', 'new', work);
});

test('same-key contenders share one preflight, release failed reservations and recheck capacity', async () => {
  const jobs = new TranscriptionJobs();
  const wait = deferred<never>();
  let attempts = 0;
  const pending = () => {
    attempts++;
    return wait.promise;
  };
  const calls = Array.from({ length: 8 }, (_, i) =>
    jobs.submit(String(i), 'input', 'first', pending),
  );
  calls.push(jobs.submit('1', 'input', 'same', pending));
  await assert.rejects(jobs.submit('1', 'changed', 'new', pending), { status: 409 });
  await assert.rejects(jobs.submit('8', 'input', 'new', pending), busy);
  assert.throws(() => jobs.get('1'), missing);
  assert.equal(attempts, 8);
  wait.reject(new Fault('配置变化', 409, 'UNAVAILABLE'));
  await Promise.all(calls.map((call) => assert.rejects(call, { code: 'UNAVAILABLE' })));
  await Promise.all(
    Array.from({ length: 8 }, (_, i) => jobs.submit(String(i), 'new', 'retry', work)),
  );
  await turn();
  assert.equal(jobs.get('1').requestId, 'retry');
});

test('cancellation and completion share one settlement, including late success and known usage', async () => {
  for (const cancelFirst of [true, false]) {
    const jobs = new TranscriptionJobs();
    const gate = deferred<void>();
    const settle = deferred<void>();
    const codes: (string | undefined)[] = [];
    let releases = 0;
    await jobs.submit('id', 'input', 'first', async () => ({
      run: async (units) => {
        units.total = 7;
        await gate.promise;
        return ok();
      },
      release: () => {
        releases++;
      },
      settle: async (units, code) => {
        codes.push(code);
        assert.equal(units.total, 7);
        await settle.promise;
      },
    }));
    if (!cancelFirst) {
      gate.resolve();
      await turn();
    }
    const before = jobs.cancel('id');
    gate.resolve();
    await turn();
    const during = jobs.cancel('id');
    assert.deepEqual(codes, [cancelFirst ? 'CANCELLED' : undefined]);
    assert.equal(releases, 1);
    settle.resolve();
    const status = cancelFirst ? 'cancelled' : 'succeeded';
    assert.deepEqual(await before, { requestId: 'first', status });
    assert.deepEqual(await during, await before);
    assert.equal(jobs.get('id').status, status);
    assert.deepEqual(await jobs.cancel('id'), await before);
    assert.equal(codes.length, 1);
  }
});

test('retry a rolled back local settlement without repeating the recognition or verification', async () => {
  const jobs = new TranscriptionJobs();
  let sent = 0,
    released = 0,
    verified = 0;
  const attempts: unknown[] = [];
  await jobs.submit('key', 'input', 'id', async () => ({
    run: async (units) => {
      sent++;
      units.total = 7;
      return ok();
    },
    release: () => {
      released++;
    },
    async settle(units, code) {
      attempts.push({ ...units, code });
      if (attempts.length === 1) throw new Error('transaction rollback');
    },
    complete() {
      verified++;
    },
  }));
  await turn();
  assert.equal(verified, 0);
  assert.equal((await jobs.cancel('key')).status, 'succeeded');
  assert.equal(sent, 1);
  assert.equal(released, 1);
  assert.equal(verified, 1);
  assert.deepEqual(attempts, [
    { total: 7, code: undefined },
    { total: 7, code: undefined },
  ]);
});
