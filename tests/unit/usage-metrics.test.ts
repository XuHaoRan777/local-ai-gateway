import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measurements, MeasurementsRecorder } from '../../apps/api/src/common/measurements.ts';
import { CallProgress } from '../../apps/api/src/common/diagnostic.ts';
import type { Measurements } from '../../packages/contracts/billing.ts';

test('only real dispatches count, queue time excludes preparation, first content survives interruption', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const snapshots: Measurements[] = [];
  const meter = new MeasurementsRecorder(980, (m) => { snapshots.push(m); });
  let calls = 0;
  const progress = new CallProgress(() => calls++, meter);
  meter.images = 4;
  meter.enterQueue();
  t.mock.timers.tick(13);
  meter.leaveQueue();
  t.mock.timers.tick(47);
  progress.count('calls');
  progress.sent();
  progress.sent();
  meter.text('');
  meter.text('  ');
  meter.text({ args: 'private' });
  t.mock.timers.tick(27);
  meter.text('first');
  t.mock.timers.tick(100);
  meter.text('next');
  assert.equal(calls, 1);
  assert.equal(snapshots.length, 2);
  assert.deepEqual(meter.finish(), {
    queueMs: 13, firstTextMs: 107, inputImages: 4, upstreamCalls: 1, polls: 0, downloads: 0,
  });
  assert.deepEqual(snapshots.at(-1), meter.finish());
  assert(!('totalMs' in meter.finish()));
});

test('cancelled queue stops once, cumulative PCM in each direction keeps fractions', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const queued = new MeasurementsRecorder();
  queued.enterQueue();
  t.mock.timers.tick(21);
  const ended = queued.finish();
  t.mock.timers.tick(80);
  queued.leaveQueue();
  assert.equal(ended.upstreamCalls, 0);
  assert.equal(ended.queueMs, 21);
  assert.deepEqual(queued.finish(), ended);
  const meter = new MeasurementsRecorder();
  meter.transfer('calls');
  for (let i = 0; i < 24; i++) {
    meter.pcm('input', 2, 16000);
    meter.audio();
    meter.pcm('output', 2, 24000);
    t.mock.timers.tick(1);
  }
  assert.equal(meter.finish().inputAudioMs, 1.5);
  assert.equal(meter.finish().outputAudioMs, 1);
  assert.equal(meter.finish().firstAudioMs, 0);
});

test('image observation starts on dispatch, survives recovery, unknown previous reads stay unknown', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const meter = new MeasurementsRecorder();
  t.mock.timers.tick(100);
  meter.transfer('calls');
  meter.transfer('polls');
  t.mock.timers.tick(600);
  meter.transfer('polls');
  meter.imageReady();
  t.mock.timers.tick(2000);
  meter.transfer('downloads');
  const next = new MeasurementsRecorder(1000, undefined, meter.finish());
  next.transfer('polls');
  next.imageReady();
  assert.equal(next.finish().imageGenerationMs, 600);
  assert.equal(next.finish().polls, 3);
  const legacy = new MeasurementsRecorder(1000, undefined, measurements({
    upstreamCalls: '1', polls: -1, downloads: 0.5, firstTextMs: Infinity, firstAudioMs: null,
    imageGenerationMs: Number.NaN, outputAudioMs: 0, totalMs: 1, private: 'x',
  }));
  legacy.transfer('polls');
  legacy.imageReady();
  assert.deepEqual(legacy.finish(), { outputAudioMs: 0 });
});

test('only closed read phases survive an interrupted or lost checkpoint', () => {
  let durable: Measurements = {};
  let dropped = false;
  const save = (snapshot: Measurements) => { if (!dropped) durable = snapshot; };
  const meter = new MeasurementsRecorder(0, save);
  meter.expectResults(true);
  meter.transfer('calls');
  meter.transfer('polls');
  assert.equal(durable.upstreamCalls, 1);
  assert.equal(durable.polls, undefined);
  const polling = new MeasurementsRecorder(0, undefined, measurements(durable));
  polling.transfer('polls');
  assert.equal(polling.finish().polls, undefined);
  meter.transfer('polls');
  meter.pollingComplete();
  meter.transfer('downloads');
  meter.imageReady();
  assert.equal(durable.polls, 2);
  assert.equal(durable.downloads, undefined);
  dropped = true;
  meter.transfer('downloads');
  meter.downloadsComplete();
  assert.equal(meter.finish().downloads, 2);
  const resumed = new MeasurementsRecorder(0, save, measurements(durable));
  resumed.expectResults(true);
  resumed.transfer('polls');
  resumed.pollingComplete();
  resumed.transfer('downloads');
  assert.equal(resumed.finish().polls, 3);
  assert.equal(resumed.finish().downloads, undefined);
  assert.equal(resumed.finish().imageGenerationMs, durable.imageGenerationMs);
});
