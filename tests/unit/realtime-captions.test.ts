import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { model, preset, connection } from '../../packages/contracts/index.ts';
import { omni38 } from '../../packages/contracts/qwen-omni.ts';
import { livePlan } from '../../packages/ai-core/src/index.ts';
import { sendLiveFrame } from '../../apps/api/src/modules/realtime/live.ts';
import { LiveTurns } from '../../apps/api/src/modules/realtime/turns.ts';
import { supportsTranscripts } from '../../apps/api/src/modules/models/realtime-catalog.ts';
import { updateCaptions } from '../../apps/web/src/features/modalities/Captions.tsx';

const base = 'https://demo.cn-beijing.maas.aliyuncs.com';
const c = connection.parse({
  name: 'test',
  enabled: true,
  primary: false,
  timeout: 10,
  parallel: 1,
  auth: 'bearer',
  base,
});
const protocol = 'Qwen Omni Realtime';
const m = model.parse({
  alias: 'omni',
  name: 'omni',
  protocol,
  upstream: omni38,
  connection: randomUUID(),
  template: preset(protocol),
  primary: true,
  enabled: true,
  vision: false,
  system: '',
});
test('enhancement is limited to trusted workspaces and explicit recognition', () => {
  for (const host of [base, base.replace('cn-beijing', 'ap-southeast-1')])
    assert(supportsTranscripts(m, { ...c, base: host }));
  for (const host of [
    'https://dashscope.aliyuncs.com',
    'https://cn-beijing.maas.aliyuncs.com',
    base + '.example',
    base + ':8443',
    base.replace('https', 'http'),
    base.replace('demo', 'a.b'),
    base.replace('cn-beijing', 'us-west-1'),
  ])
    assert(!supportsTranscripts(m, { ...c, base: host }));
  assert(!supportsTranscripts({ ...m, upstream: omni38 + '-test' }, c));
  assert(!supportsTranscripts({ ...m, protocol: 'OpenAI Realtime' }, c));
  assert(!supportsTranscripts(m, { ...c, auth: 'custom' }));
  for (const choice of [undefined, 'output', 'input', 'both'] as const) {
    const setup = livePlan(c, m, '', undefined, undefined, choice).setup;
    assert.equal(
      JSON.stringify(setup).includes('qwen3-asr-flash-realtime'),
      choice === 'input' || choice === 'both',
    );
  }
});

function live(auto = false) {
  const sent: any[] = [],
    received: any[] = [];
  const turns = new LiveTurns(
    livePlan(c, m, ''),
    auto,
    10000,
    {
      upstream: (e) => sent.push(e),
      notify: (e) => received.push(e),
      play: (data) => received.push(data),
      reset: () => {},
    },
    'both',
  );
  const say = () => {
    turns.control('start');
    turns.pcm(Buffer.alloc(3200, 8));
    turns.control('commit');
  };
  const emit = (msg: object) => turns.captions!.receive(msg);
  const ack = (n: number) => emit({ type: 'input_audio_buffer.committed', item_id: 'i' + n });
  const create = (n: number) => emit({ type: 'response.created', response: { id: 'r' + n } });
  const media = (n: number) => ({ item_id: 'o' + n, response_id: 'r' + n });
  const finish = (n: number, total?: number) =>
    emit({
      type: 'response.done',
      response: { id: 'r' + n, status: 'completed', usage: { total_tokens: total } },
    });
  const input = (n: number) =>
    emit({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'i' + n,
      transcript: '本人',
    });
  const output = (n: number) =>
    emit({ type: 'response.audio_transcript.done', ...media(n), transcript: '模型' });
  const audio = (n: number) =>
    emit({ type: 'response.audio.delta', ...media(n), delta: 'pcm' + n, event_id: 'event' + n });
  return { sent, received, turns, say, emit, ack, create, audio, input, output, finish };
}

for (const auto of [true, false])
  test('two turns wait for selected captions, preserving settled usage ' + auto, () => {
    const { turns, say, ack, create, audio, finish, input, output, received, sent } = live(auto);
    for (const i of [1, 2]) {
      say();
      assert.equal(sent.filter((e) => e.type === 'response.create').length, i - 1);
      ack(i);
      ack(i);
      create(i);
      create(i);
      audio(i);
      audio(i);
      finish(i, i === 1 ? 6 : undefined);
      input(i - 1);
      output(i - 1);
      finish(i, 999);
      assert.equal(turns.waitingForReply, true);
      input(i);
      input(i);
      assert.equal(turns.waitingForReply, true);
      output(i);
      output(i);
      assert.equal(turns.waitingForReply, false);
      assert.equal(turns.completedAudio, true);
      assert.deepEqual(turns.units, i === 1 ? { total: 6 } : {});
    }
    assert.deepEqual(
      received.filter((e) => e.type === 'done').map((e) => e.turnId),
      [1, 2],
    );
    assert.equal(received.filter((e) => e.type === 'caption').length, 4);
    assert.deepEqual(
      received.filter((e) => typeof e === 'string'),
      ['pcm1', 'pcm2'],
    );
  });

for (const stage of ['commit', 'create', 'audio', 'final'])
  test('double interruption while awaiting ' + stage, () => {
    const { turns, say, ack, create, audio, finish, input, output, received, sent } = live();
    say();
    if (stage !== 'commit') ack(1);
    if (stage === 'audio' || stage === 'final') create(1);
    if (stage === 'final') {
      audio(1);
      finish(1, 4);
    }
    turns.control('interrupt');
    say();
    turns.control('interrupt');
    say();
    if (stage === 'commit') ack(1);
    if (stage === 'create') create(1);
    if (stage !== 'final') finish(1, 1000);
    const n = stage === 'final' ? 3 : 2;
    if (stage === 'final') ack(2);
    ack(n);
    create(n);
    input(1);
    output(1);
    audio(1);
    finish(1, 99);
    assert(!turns.completedAudio);
    input(n);
    output(n);
    audio(n);
    finish(n, 8);
    assert.deepEqual(turns.units, { total: stage === 'final' ? 12 : 8 });
    assert.deepEqual(
      received.filter((e) => e.type === 'interrupted').map((e) => e.turnId),
      [1, 2],
    );
    assert.deepEqual(
      received.filter((e) => e.type === 'caption').map((e) => e.turnId),
      [3, 3],
    );
    assert.deepEqual(received.at(-1), { type: 'done', turnId: 3 });
    assert.equal(
      sent.filter((e) => e.type === 'response.create').length,
      stage === 'commit' ? 1 : 2,
    );
  });
test('mismatched or malformed parts never certify a turn', () => {
  for (const event of [
    {
      type: 'response.audio_transcript.done',
      response_id: 'r1',
      item_id: 'bad',
      transcript: 'bad',
    },
    { type: 'response.audio_transcript.done', response_id: 'r1', item_id: 'o1', transcript: ' ' },
    { type: 'response.audio.delta', item_id: 'o1', delta: 'invalid' },
    { type: 'conversation.item.input_audio_transcription.failed', item_id: 'i1' },
    {
      type: 'conversation.item.input_audio_transcription.delta',
      item_id: 'i1',
      event_id: 'b',
      text: 1,
      stash: '',
    },
    { type: 'response.done', response: { id: 'r1', status: 'failed' } },
    { type: 'response.done', error: 'bad', response: { id: 'r1', status: 'completed' } },
    {
      type: 'response.done',
      response: { id: 'r1', status: 'completed', status_details: { error: {} } },
    },
    {
      type: 'conversation.item.input_audio_transcription.partial.completed',
      item_id: 'i1',
      transcript: 'bad',
    },
    {
      type: 'response.audio_transcript.done',
      response_id: 'r1',
      item_id: 'o1',
      transcript: 'bad',
      error: 'bad',
    },
  ]) {
    const s = live();
    s.say();
    s.ack(1);
    s.create(1);
    s.audio(1);
    assert.throws(() => s.emit(event));
    assert(!s.turns.completedAudio);
  }
});
test('desktop replaces partials and freezes interrupted rows', () => {
  const partial = {
    type: 'caption',
    turnId: 1,
    direction: 'input',
    phase: 'partial',
    update: 'replace',
    text: '临时',
  } as const;
  const a = updateCaptions([], { type: 'turn_started', turnId: 1 });
  const b = updateCaptions(updateCaptions(a, partial), { ...partial, text: '改写' });
  assert.equal(b[0].input?.text, '改写');
  const c = updateCaptions(b, { type: 'interrupted', turnId: 1 });
  assert.equal(updateCaptions(c, { ...partial, phase: 'final' }), c);
});

test('input and output counts from different replies do not make a total', () => {
  const s = live();
  for (const n of [1, 2]) {
    s.say();
    s.ack(n);
    s.create(n);
    s.audio(n);
    s.input(n);
    s.output(n);
    s.emit({
      type: 'response.done',
      response: {
        id: 'r' + n,
        status: 'completed',
        usage: n === 1 ? { input_tokens: 4 } : { output_tokens: 7 },
      },
    });
    assert.deepEqual(s.turns.units, n === 1 ? { input: 4 } : {});
  }
});

test('backpressure rejects a whole frame without partial sends on either side', () => {
  for (const side of ['upstream', 'client'] as const) {
    let sent = 0;
    const socket = {
      readyState: 1 as const,
      bufferedAmount: side === 'upstream' ? 512000 : 1048576,
      send: () => {
        sent++;
      },
    };
    assert.throws(() => sendLiveFrame(socket, side, 'test'), { code: 'CONGESTION' });
    assert.equal(sent, 0);
    socket.bufferedAmount = 0;
    sendLiveFrame(socket, side, Buffer.alloc(3200));
    assert.equal(sent, 1);
  }
});
