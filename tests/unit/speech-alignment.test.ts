import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { alignedProduct } from '../../apps/api/src/modules/speech/alignment.ts';

const header = Buffer.from(
  '52494646bfffff7f57415645666d74201000000001000100c05d000080bb000002001000646174619bffff7f',
  'hex',
);
const samples = Buffer.alloc(4800);
const wav = Buffer.concat([header, samples]);
const input = {
  input: '一',
  voice: 'xunanchuan_v3.1',
  sampleRate: 24000,
  format: 'pcm',
  alignment: { granularity: 'character' },
} as const;
function event(type: string, bytes?: Buffer, id = 'a', request = 'r', index = 0) {
  const output = {
    ...(type === 'stop'
      ? { finish_reason: 'stop' }
      : {
          type: 'sentence-' + type,
          finish_reason: 'null',
          sentence: {
            index,
            words: [
              {
                text: '一',
                begin_time: 10 + 100 * index,
                end_time: 50 + 100 * index,
                begin_index: 0,
                end_index: 1,
              },
            ],
          },
        }),
    audio: { id, data: bytes?.toString('base64') ?? '' },
  };
  return Buffer.from(
    'event:result\ndata:' +
      JSON.stringify({
        request_id: request,
        output,
        usage: { total_tokens: type === 'stop' ? 9 : 4 },
      }) +
      '\n\n',
  );
}
const begin = event('begin'),
  end = event('end'),
  stop = event('stop'),
  audio = event('synthesis', wav);
function read(events: Buffer[], units = {}, format: 'wav' | 'pcm' = 'pcm') {
  return alignedProduct(Readable.from(events) as IncomingMessage, units, { ...input, format }, '');
}

test('alignment rejects inconsistent request and audio identities and missing or misplaced audio', async () => {
  assert.equal((await read([begin, audio, end, stop])).durationMs, 100);
  for (const [parts, total] of [
    [[begin, event('synthesis', wav, 'b'), end, stop], 4],
    [[begin, event('synthesis', wav, 'a', 'other'), end, stop], 4],
    [[begin, audio, end, event('stop', undefined, 'a', 'other')], 9],
    [[event('begin', wav), end, stop], 4],
    [[begin, audio, event('synthesis'), end, stop], 4],
    [[begin, audio, event('end', samples), stop], 4],
  ] as [Buffer[], number][]) {
    const units = {};
    await assert.rejects(read(parts, units), { code: 'FORMAT' });
    assert.deepEqual(units, { total });
  }
});

test('a sentence with just the WAV header cannot borrow samples from the next sentence', async () => {
  const second = (bytes: Buffer) => [
    event('begin', undefined, 'a', 'r', 1),
    event('synthesis', bytes, 'a', 'r', 1),
    event('end', undefined, 'a', 'r', 1),
    stop,
  ];
  const first = [begin, event('synthesis', header)];
  const units = {};
  await assert.rejects(read([...first, end, ...second(Buffer.concat([samples, samples]))], units), {
    code: 'FORMAT',
  });
  assert.deepEqual(units, { total: 9 });
  const result = await read([...first, event('synthesis', samples), end, ...second(samples)]);
  assert.equal(result.durationMs, 200);
  assert.equal(result.alignment.characters.length, 2);
});

test('alignment rejects a second WAV even across synthesis events without rejecting a plain RIFF sample', async () => {
  for (const format of ['wav', 'pcm'] as const) {
    for (const split of [2, 4, 11, 16, 43, 44]) {
      const units = {};
      await assert.rejects(
        read(
          [
            begin,
            audio,
            event('synthesis', wav.subarray(0, split)),
            event('synthesis', wav.subarray(split)),
            end,
            stop,
          ],
          units,
          format,
        ),
        { code: 'FORMAT' },
      );
      assert.deepEqual(units, { total: 9 });
    }
    const tail = Buffer.from(samples);
    tail.write('RIFF');
    assert.equal(
      (await read([begin, audio, event('synthesis', tail), end, stop], {}, format)).durationMs,
      200,
    );
  }
});
