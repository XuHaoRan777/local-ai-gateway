import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recordingDuration, recordingMime } from '../../apps/api/src/modules/speech/audio.ts';
import { transcriptionText } from '../../packages/ai-core/src/index.ts';

test('only a known complete sample layout proves duration', () => {
  const bytes = Buffer.from(
    '524946462600000057415645666d74201000000001000100c05d000080bb00000200100064617461020000000000',
    'hex',
  );
  assert.deepEqual(recordingDuration(bytes, 'wav'), 1000 / 24000);
  bytes[44] = 1;
  const multi = Buffer.concat([bytes, Buffer.from('64617461020000000000', 'hex')]);
  multi.writeUInt32LE(multi.length - 8, 4);
  assert.equal(recordingMime(multi).ext, 'wav');
  assert.deepEqual(recordingDuration(multi, 'wav'), undefined);
  bytes.writeUInt16LE(6, 20);
  assert.equal(recordingMime(bytes).ext, 'wav');
  assert.deepEqual(recordingDuration(bytes, 'wav'), undefined);
  const first = Buffer.alloc(192),
    second = Buffer.alloc(288);
  first.set([255, 243, 132, 192]);
  second.set([255, 243, 136, 192]);
  const mixed = Buffer.concat([first, second]);
  assert.equal(recordingMime(mixed).ext, 'mp3');
  assert.deepEqual(recordingDuration(mixed, 'mp3'), undefined);
  assert.deepEqual(recordingDuration(first, 'mp3'), 24);
});

test('basic transcription returns only text and rejects invalid or sensitive text', () => {
  const transcript = { text: 'A. B!' };
  const read = (raw: unknown) => transcriptionText(raw, 'key', true);
  assert.equal(transcriptionText({ text: 'x\0' }, 'key', false), 'x\0');
  for (const status of ['failed', ' FAILED ', 'Error', 'CANCELED'])
    assert.throws(() => read({ ...transcript, status }), { code: 'REJECTED' });
  for (const status of ['incomplete', ' PARTIAL ', 'IN_PROGRESS'])
    assert.throws(() => read({ ...transcript, status }), { code: 'INCOMPLETE' });
  assert.equal(transcriptionText({ text: 'x', status: 'FAILED' }, '', false), 'x');
  for (const raw of [{}, { text: 4 }, { text: 'private key' }])
    assert.throws(() => transcriptionText(raw, 'key', false), { code: 'FORMAT' });
  assert.equal(transcriptionText({ text: '' }, '', false), '');
});
