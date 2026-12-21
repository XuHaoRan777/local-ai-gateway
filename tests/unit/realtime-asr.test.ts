import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { model, preset } from '../../packages/contracts/index.ts';
import { asrModel, asrProtocol } from '../../packages/contracts/catalog.ts';
import { checkAsrHandshake } from '../../packages/ai-core/src/realtime/asr.ts';
import { supportsAsr } from '../../apps/api/src/modules/models/realtime-catalog.ts';
import {
  capture,
  asrVerification,
  invalidate,
} from '../../apps/api/src/modules/models/verification.ts';
import { watchLive } from '../../apps/api/src/modules/realtime/watch.ts';
import { AsrTurns } from '../../apps/api/src/modules/realtime/asr-turns.ts';
import { updateCaptions } from '../../apps/web/src/features/modalities/Captions.tsx';

test('ASR accepts only exact regional workspaces, model, path and bearer authentication', () => {
  const m = model.parse({
    connection: randomUUID(),
    alias: 'demo',
    name: 'demo',
    enabled: true,
    primary: true,
    protocol: asrProtocol,
    upstream: asrModel,
    template: preset(asrProtocol),
    vision: false,
    system: '',
  });
  const base = 'https://abc.cn-beijing.maas.aliyuncs.com';
  const c = { base, auth: 'bearer' as const };
  for (const host of [base, base.replace('cn-beijing', 'ap-southeast-1')])
    assert(supportsAsr(m, { ...c, base: host }, false));
  for (const host of [
    base + '.example',
    base + ':444',
    base + '/bad',
    base.replace('abc.', ''),
    base.replace('cn-beijing', 'us-west-1'),
    base.replace('https', 'http'),
    'https://dashscope.aliyuncs.com',
  ])
    assert(!supportsAsr(m, { ...c, base: host }, false));
  assert(!supportsAsr(m, { ...c, auth: 'custom' }, false));
  assert(!supportsAsr({ ...m, protocol: 'Qwen Omni Realtime' }, c, false));
  assert(!supportsAsr({ ...m, upstream: asrModel + '-test' }, c, false));
  assert(!supportsAsr({ ...m, template: { ...m.template, headers: { X: '1' } } }, c, false));
  assert(!supportsAsr({ ...m, template: { ...m.template, route: '/v1/realtime' } }, c, false));
});

test('ASR manual update can omit turn_detection while explicit server VAD is rejected', () => {
  const session = { input_audio_format: 'pcm', sample_rate: 16000, modalities: ['text'] };
  const updated = (fields: object) =>
    checkAsrHandshake({ type: 'session.updated', session: { ...session, ...fields } }, true);
  // 百炼对显式 null 的成功确认会省略该字段，创建帧仍可携带默认 VAD。
  checkAsrHandshake(
    { type: 'session.created', session: { turn_detection: { type: 'server_vad' } } },
    false,
  );
  updated({});
  updated({ turn_detection: null });
  for (const turn_detection of [{ type: 'server_vad' }, {}, false, 'null', 0])
    assert.throws(() => updated({ turn_detection }), /上游自动断句/);
  assert.throws(() => updated({ input_audio_format: 'opus' }), /PCM/);
  assert.throws(() => updated({ sample_rate: 8000 }), /16 kHz/);
  assert.throws(() => updated({ modalities: ['audio'] }), /纯文本/);
  assert.throws(() => updated({ error: {} }), /拒绝了识别参数/);
  assert.throws(() => checkAsrHandshake({ type: 'session.created', session }, true), /配置确认/);
});

test('ASR handshake errors identify the stage without exposing any provider value', () => {
  const session = { input_audio_format: 'pcm16', turn_detection: null, modalities: ['text'] };
  const check = (changes: object) =>
    checkAsrHandshake({ type: 'session.updated', session: { ...session, ...changes } }, true);
  check({});
  for (const configured of [false, true]) {
    const type = configured ? 'session.updated' : 'session.created';
    assert.throws(() => checkAsrHandshake({ type, session: [] }, configured), {
      message: configured ? '百炼识别配置确认格式异常' : '百炼识别会话创建格式异常',
    });
    assert.throws(
      () => checkAsrHandshake({ type: 'error', error: { message: 'private' } }, configured),
      { message: configured ? '百炼拒绝了识别参数' : '百炼拒绝创建识别会话' },
    );
  }
  assert.throws(() => check({ turn_detection: { type: 'server_vad' } }), /上游自动断句/);
  assert.throws(() => check({ input_audio_format: 'private' }), { message: '百炼未确认 PCM 音频格式' });
  assert.throws(() => check({ sample_rate: 8000 }), /16 kHz/);
  assert.throws(() => check({ modalities: ['audio'] }), /纯文本/);
  assert.throws(() => check({ status: 'failed' }), /拒绝了识别参数/);
});

function session(auto = false) {
  const frames: any[] = [],
    sent: number[] = [],
    times: number[] = [];
  const s = new AsrTurns(auto, 5000, {
    notify: (event) => frames.push(event),
    submit: (audio, ack) => {
      sent.push(audio.length);
      ack();
    },
    finish: () => frames.push('finish'),
    complete: () => frames.push('complete'),
    reset: (ms) => times.push(ms),
  });
  const ack = (item_id: string) => s.receive({ type: 'input_audio_buffer.committed', item_id });
  const final = (item_id: string, transcript: string, usage = {}) =>
    s.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id,
      transcript,
      usage,
    });
  const say = () => {
    s.control('start');
    s.pcm(Buffer.alloc(3200, 7));
    s.control('commit');
  };
  return { s, frames, sent, times, ack, final, say };
}

test('ASR local VAD ignores silence and restarts with a valid tail while an earlier turn waits', () => {
  const { s, sent, ack, frames, final } = session(true);
  s.control('start');
  s.pcm(Buffer.alloc(32000));
  s.control('commit');
  assert.deepEqual(sent, []);
  assert.deepEqual([...frames], [{ type: 'capture_stopped', waiting: false }]);
  s.control('start');
  s.pcm(Buffer.alloc(3200, 8));
  s.pcm(Buffer.alloc(19200));
  s.pcm(Buffer.alloc(3202, 8));
  s.control('commit');
  assert.deepEqual(sent, [22400]);
  s.control('interrupt');
  ack('a');
  ack('b');
  assert.deepEqual(sent, [22400, 3202]);
  final('b', 'second', { seconds: 17 });
  final('a', 'late');
  assert.deepEqual(s.units, {});
  assert.deepEqual(
    frames.filter((f) => f.type === 'caption').map((f) => f.text),
    ['second'],
  );
  assert.deepEqual(
    frames.filter((f) => f.type === 'done').map((f) => f.turnId),
    [2],
  );
});

test('ASR frame ordering, minimum, alignment, per-frame and cumulative budget fail explicitly', () => {
  const { s, sent, ack, final } = session();
  assert.throws(() => s.pcm(Buffer.alloc(2)), /先开始/);
  assert.throws(() => s.control('commit'), /没有正在/);
  assert.throws(() => s.control('other'), /未知/);
  s.control('start');
  assert.throws(() => s.control('start'), /已经/);
  assert.throws(() => s.control('commit'), /空录音/);
  assert.throws(() => s.pcm(Buffer.alloc(0)), /帧为空/);
  assert.throws(() => s.pcm(Buffer.alloc(3)), /对齐/);
  assert.throws(() => s.pcm(Buffer.alloc(32002)), /1 秒/);
  s.pcm(Buffer.alloc(3000));
  assert.throws(() => s.control('commit'), /不足/);
  s.pcm(Buffer.alloc(200));
  s.control('commit');
  ack('a');
  final('a', 'one');
  s.control('start');
  for (let i = 0; i < 59; i++) s.pcm(Buffer.alloc(32000));
  s.pcm(Buffer.alloc(28800));
  assert.throws(() => s.pcm(Buffer.alloc(2)), { code: 'AUDIO_LIMIT' });
  s.control('commit');
  assert.throws(() => s.control('start'), { code: 'AUDIO_LIMIT' });
  assert.deepEqual(sent, [3200, 1916800]);
});

test('ASR pending deadline survives new input, close drops uncommitted data and requires exact finish', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100 });
  const { s, say, times, frames, sent, ack, final } = session();
  say();
  t.mock.timers.tick(3100);
  s.control('start');
  s.pcm(Buffer.alloc(4000));
  s.control('close');
  assert.equal(times.at(-1), 1900);
  assert.deepEqual(sent, [3200]);
  assert.throws(() => s.receive({ type: 'session.finished' }));
  assert.throws(() => final('unknown', 'too early'));
  ack('a');
  final('a', 'ok', { total_tokens: 5 });
  final('a', 'late', { total_tokens: 50 });
  assert.deepEqual(s.units, { total: 5 });
  assert.equal(frames.at(-1), 'finish');
  assert.throws(() => s.receive({ type: 'session.finished', error: {} }));
  s.receive({ type: 'session.finished' });
  assert.equal(frames.at(-1), 'complete');
});

test('ASR protocol faults identify the failed stage without exposing transcripts or IDs', () => {
  const { s, say, ack } = session();
  const prefix = 'conversation.item.input_audio_transcription.';
  say();
  const partial = { type: prefix + 'text', item_id: 'private-id', text: 'private-text' };
  const fault = (msg: object, message: string) =>
    assert.throws(() => s.receive(msg), { code: 'ASR_EVENT', message });
  fault(partial, '百炼在提交确认前返回了临时稿');
  fault({ type: 'input_audio_buffer.committed', item_id: 7 }, '百炼提交确认缺少识别项标识');
  ack('current');
  fault(partial, '百炼临时稿与已提交的轮次不匹配');
  fault({ ...partial, item_id: 'current', text: 7 }, '百炼临时稿的文本格式异常');
  fault({ type: prefix + 'completed', item_id: 'current', transcript: ' ' }, '百炼未返回有效终稿');
  fault({ type: 'error', error: { message: 'private' } }, '百炼拒绝了识别请求');
});

test('ASR ack without an item waits for the matching result and never reassigns late text', () => {
  const { s, say, frames, final, sent } = session();
  const ack = { type: 'input_audio_buffer.committed' };
  const partial = { type: 'conversation.item.input_audio_transcription.text', item_id: 'a', text: 'A' };
  say();
  say();
  s.receive(ack);
  s.receive(ack);
  s.receive({ type: 'conversation.item.created', item: { id: 'a' } });
  s.receive(partial);
  assert.deepEqual(sent, [3200]);
  assert.throws(() => final('wrong', 'unrelated'));
  s.control('interrupt');
  s.control('close');
  final('a', 'ignored', { total_tokens: 2 });
  assert.deepEqual(sent, [3200, 3200]);
  s.receive(ack);
  s.receive({ ...partial, text: 'late' });
  final('a', 'late', { total_tokens: 100 });
  final('b', 'second', { total_tokens: 3 });
  assert.deepEqual(s.units, { total: 5 });
  assert.deepEqual(frames.filter((x) => x.type === 'caption').map((x) => [x.turnId, x.text]), [
    [1, 'A'],
    [2, 'second'],
  ]);
  assert.equal(frames.at(-1), 'finish');
});

test('ASR creation notifications may omit their id or precede the commit acknowledgement', () => {
  const created = (id?: string) => ({ type: 'conversation.item.created', item: { id } });
  const committed = { type: 'input_audio_buffer.committed' };
  const { s, say, final, frames, sent } = session();
  say();
  say();
  s.receive(committed);
  s.receive(created());
  s.receive(created(''));
  assert.deepEqual(sent, [3200]);
  final('a', 'first');
  s.receive(created('b'));
  assert.throws(() => final('b', 'too early'), /提交确认前/);
  assert.throws(() => s.receive(created('x')), /不匹配/);
  assert.throws(() => s.receive({ ...committed, item_id: 'x' }), /不匹配/);
  s.receive(committed);
  assert.throws(() => final('x', 'wrong'), /不匹配/);
  final('b', 'second');
  assert.deepEqual(frames.filter((f) => f.type === 'caption').map((f) => f.text), ['first', 'second']);
});

test('ASR never lets an unsent second turn claim a conflicting created item', () => {
  for (const deferred of [true, false]) {
    const { s, say, ack, sent, frames } = session();
    const created = (id: string) => s.receive({ type: 'conversation.item.created', item: { id } });
    say();
    if (deferred) {
      say();
      s.receive({ type: 'input_audio_buffer.committed' });
    } else ack('a');
    created('a');
    created('a');
    assert.throws(() => created('x'), {
      code: 'ASR_EVENT', message: '百炼创建的识别项与本轮不匹配',
    });
    assert.deepEqual(sent, [3200]);
    assert.equal(s.units, undefined);
    assert(!frames.some((e) => e.type === 'done' || e.type === 'caption'));
  }
});

test('ASR serial items use both boundaries and event IDs for unlabelled results', () => {
  const { s, say, frames, sent } = session();
  const open = () => {
    s.receive({ type: 'input_audio_buffer.committed' });
    s.receive({ type: 'conversation.item.created', item: { id: null } });
  };
  const text = { type: 'conversation.item.input_audio_transcription.text', event_id: 'p1', text: 'first' };
  const result = {
    type: 'conversation.item.input_audio_transcription.completed',
    event_id: 'f1', transcript: 'ignore', usage: { total_tokens: 2 },
  };
  say();
  say();
  open();
  s.receive(text);
  s.control('interrupt');
  assert.deepEqual(sent, [3200]);
  s.receive(result);
  assert.deepEqual(sent, [3200, 3200]);
  open();
  s.receive(text);
  s.receive(result);
  s.receive({ ...text, event_id: 'p2', text: undefined, stash: 'next' });
  s.receive({ ...result, event_id: 'f2', transcript: 'second', usage: { total_tokens: 3 } });
  s.control('close');
  assert.deepEqual(s.units, { total: 5 });
  assert.deepEqual(frames.filter((f) => f.type === 'caption').map((f) => [f.turnId, f.text]), [
    [1, 'first'], [2, 'next'], [2, 'second'],
  ]);
  assert.deepEqual(frames.filter((f) => f.type === 'done').map((f) => f.turnId), [2]);
  assert.equal(frames.at(-1), 'finish');
});

test('ASR malformed or failed creations cannot open an anonymous result window', () => {
  for (const item of [[], 42, 'bad', { status: 'failed' }, { status: 'canceled' }, { error: {} }]) {
    const { s, say, frames } = session();
    say();
    s.receive({ type: 'input_audio_buffer.committed' });
    assert.throws(() => s.receive({ type: 'conversation.item.created', item }), {
      code: 'ASR_EVENT', message: '百炼识别项创建状态或格式异常',
    });
    assert.throws(() => s.receive({
      type: 'conversation.item.input_audio_transcription.completed',
      event_id: 'f', transcript: 'ignore', usage: { total_tokens: 9 },
    }));
    assert(!s.completed);
    assert.equal(s.units, undefined);
    assert(!frames.some((f) => f.type === 'done' || f.type === 'caption'));
  }
});

test('ASR refuses ambiguous, malformed and non-deduplicable anonymous results', () => {
  const completed = {
    type: 'conversation.item.input_audio_transcription.completed',
    event_id: 'test', transcript: 'wrong', usage: { total_tokens: 88 },
  };
  for (const scenario of ['overlap', 'before-ack', 'no-creation', 'no-event', 'invalid-item', 'bound']) {
    const { s, say, ack, frames } = session();
    if (scenario === 'overlap') {
      say();
      ack('previous');
    }
    say();
    if (scenario !== 'before-ack') s.receive({ type: 'input_audio_buffer.committed' });
    if (scenario !== 'no-creation')
      s.receive({ type: 'conversation.item.created', item: { id: scenario === 'bound' ? 'a' : null } });
    assert.throws(() => s.receive({
      ...completed,
      ...(scenario === 'no-event' ? { event_id: undefined } : {}),
      ...(scenario === 'invalid-item' ? { item_id: 5 } : {}),
    }), { code: 'ASR_EVENT' }, scenario);
    assert.equal(s.units, undefined);
    assert(!frames.some((f) => f.type === 'done' || f.type === 'caption'));
  }
});

test('ASR anonymous commit alone requires identified results and a successful terminal status', () => {
  const { s, say, frames, final } = session();
  const completed = { type: 'conversation.item.input_audio_transcription.completed', transcript: 'ok' };
  say();
  s.receive({ type: 'input_audio_buffer.committed' });
  assert.throws(() => s.receive(completed), /标识/);
  for (const status of ['canceled', 'error']) {
    assert.throws(() => s.receive({ ...completed, status, item_id: 'a' }));
    assert(!s.completed);
  }
  final('a', 'ok');
  s.control('close');
  for (const status of ['canceled', 'error']) {
    assert.throws(() => s.receive({ type: 'session.finished', status }));
    assert.equal(frames.at(-1), 'finish');
  }
  s.receive({ type: 'session.finished' });
  assert.equal(frames.at(-1), 'complete');
});

test('ASR snapshot replacement updates the correct row even after a new turn starts', () => {
  const { s, say, ack, final, frames } = session();
  say();
  say();
  ack('a');
  ack('b');
  const partial = {
    type: 'conversation.item.input_audio_transcription.text',
    item_id: 'a',
    event_id: 'p',
    text: 'first',
    stash: '?',
  };
  s.receive(partial);
  s.receive({ ...partial, text: 'duplicate' });
  final('b', 'second');
  final('a', 'first!');
  s.receive({ ...partial, event_id: 'late' });
  assert.deepEqual(
    frames.filter((x) => x.type === 'caption').map((x) => x.text),
    ['first?', 'second', 'first!'],
  );
  const rows = frames.reduce(updateCaptions, []);
  assert.deepEqual(
    rows.map((row: any) => row.input.text),
    ['first!', 'second'],
  );
});

test('ASR samples are isolated by mode and alias, late or invalidated results cannot overwrite', () => {
  const sample = { operation: 'realtime_asr', conditions: { mode: 'manual' } } as const;
  const old = capture('first')(sample);
  capture('first')(sample)('UPSTREAM');
  old();
  assert.equal(asrVerification('first', 'manual').status, 'failed');
  assert.equal(asrVerification('first', 'auto').status, 'unverified');
  assert.equal(asrVerification('other', 'manual').status, 'unverified');
  const stale = capture('first')(sample);
  invalidate('first');
  stale();
  assert.equal(asrVerification('first', 'manual').status, 'stale');
});

test('live timers distinguish handshake, configuration errors, idle and absolute expiry', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const outcomes: string[] = [];
  const stop = (_: string, code: string) => outcomes.push(code);
  let watch = watchLive(async () => true, stop);
  t.mock.timers.tick(15000);
  watch.dispose();
  watch = watchLive(async () => {
    throw new Error();
  }, stop);
  t.mock.timers.tick(3000);
  await Promise.resolve();
  watch.dispose();
  watch = watchLive(async () => true, stop);
  watch.ready();
  t.mock.timers.tick(90000);
  watch.dispose();
  watch = watchLive(async () => true, stop);
  watch.ready();
  for (let i = 0; i < 10; i++) {
    watch.reset();
    t.mock.timers.tick(60000);
  }
  watch.dispose();
  assert.deepEqual(outcomes, ['HANDSHAKE_TIMEOUT', 'CONFIG_CHECK', 'TIMEOUT', 'SESSION_LIMIT']);
});
