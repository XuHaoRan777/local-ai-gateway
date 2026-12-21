import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recordingInfo, recordingMime } from '../../apps/api/src/modules/speech/audio.ts';
import { detailedTranscript, transcriptionText } from '../../packages/ai-core/src/index.ts';
import {
  transcriptionOptions,
  type AppliedTranscription,
} from '../../packages/contracts/transcription.ts';
import { api, matches } from './public-contract.ts';

test('transcription option schema agrees on Unicode lengths and conflicting output requests', () => {
  const schema = api.components.schemas.TranscriptionOptions;
  for (const [valid, values] of [
    [
      true,
      [
        { language: 'auto' },
        { punctuation: false },
        { timestamps: 'word' },
        { diarization: true },
        { subtitle: 'srt', timestamps: 'both' },
        { keywords: ['🎤'.repeat(64), 'two words'] },
        { keywords: Array.from({ length: 32 }, (_, i) => String(i)) },
      ],
    ],
    [
      false,
      [
        undefined,
        null,
        '',
        {},
        [],
        { model: 'x' },
        { timestamps: 'word', diarization: true },
        { timestamps: 'word', subtitle: 'srt' },
        { diarization: false },
        { punctuation: 'false' },
        { keywords: ['\t'] },
        { keywords: ['a\nb'] },
        { keywords: ['a\u0085'] },
        { keywords: ['\ud800'] },
        { keywords: ['a', 'a'] },
        { keywords: ['<'] },
        { keywords: ['  '] },
        { keywords: ['🎤'.repeat(65)] },
      ],
    ],
  ] as const) {
    for (const item of values) {
      assert.equal(transcriptionOptions.safeParse(item).success, valid);
      assert.equal(matches(schema, item), valid);
    }
  }
});

test('only a known complete sample layout proves silence or duration', () => {
  const bytes = Buffer.from(
    '524946462600000057415645666d74201000000001000100c05d000080bb00000200100064617461020000000000',
    'hex',
  );
  assert.deepEqual(recordingInfo(bytes, 'wav'), { silent: true, durationMs: 1000 / 24000 });
  bytes[44] = 1;
  const multi = Buffer.concat([bytes, Buffer.from('64617461020000000000', 'hex')]);
  multi.writeUInt32LE(multi.length - 8, 4);
  assert.equal(recordingMime(multi).ext, 'wav');
  assert.deepEqual(recordingInfo(multi, 'wav'), { silent: false });
  bytes.writeUInt16LE(6, 20);
  assert.equal(recordingMime(bytes).ext, 'wav');
  assert.deepEqual(recordingInfo(bytes, 'wav'), { silent: false });
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt32LE(24000, 28);
  bytes.writeUInt16LE(1, 32);
  bytes.writeUInt16LE(8, 34);
  assert(!recordingInfo(bytes.fill(0, 44), 'wav').silent);
  assert(recordingInfo(bytes.fill(128, 44), 'wav').silent);
  const first = Buffer.alloc(192),
    second = Buffer.alloc(288);
  first.set([255, 243, 132, 192]);
  second.set([255, 243, 136, 192]);
  const mixed = Buffer.concat([first, second]);
  assert.equal(recordingMime(mixed).ext, 'mp3');
  assert.deepEqual(recordingInfo(mixed, 'mp3'), { silent: false });
  assert.deepEqual(recordingInfo(first, 'mp3'), { durationMs: 24, silent: false });
});

const applied: AppliedTranscription = {
  language: 'auto',
  languageField: null,
  keywordField: null,
  keywordCount: 0,
  punctuation: null,
  diarization: false,
  timestamps: 'both',
  subtitle: 'srt',
};
const segments = [
  { text: 'A.', start: 0.05, end: 0.32 },
  { text: 'B!', start: 0.52, end: 0.95 },
];
const words = [
  { word: ' A', start: 0.08, end: 0.28 },
  { word: 'B', start: 0.55, end: 0.92 },
];
const transcript = { text: 'A. B!', segments, words };
const read = (raw: unknown, options = applied) =>
  detailedTranscript(raw, options, { silent: false, durationMs: 1000 }, 'private-key');

test('reject mixed failures and credentials split across returned labels, keep basic text unchanged', () => {
  assert.equal(transcriptionText({ text: 'x\0' }, 'key', false), 'x\0');
  for (const status of ['failed', ' FAILED ', 'Error', 'CANCELED'])
    assert.throws(() => read({ ...transcript, status }), { code: 'REJECTED' });
  for (const status of ['incomplete', ' PARTIAL ', 'IN_PROGRESS'])
    assert.throws(() => read({ ...transcript, status }), { code: 'INCOMPLETE' });
  assert.equal(transcriptionText({ text: 'x', status: 'FAILED' }, '', false), 'x');
  const text = 'private key';
  const parts = ['private-', 'key'];
  for (const timestamps of ['segment', 'word'] as const)
    assert.throws(
      () =>
        read(
          {
            text,
            segments: segments.map((s, i) => ({ ...s, text: parts[i] })),
            words: words.map((w, i) => ({ ...w, word: parts[i] })),
          },
          { ...applied, timestamps, subtitle: null },
        ),
      { code: 'FORMAT' },
    );
  assert.throws(() => read({ ...transcript, languages: parts.map((code) => ({ code })) }), {
    code: 'FORMAT',
  });
});

test('segment and word boundaries, labels, gaps, and text must agree with each other and the file', () => {
  const valid = read(transcript);
  assert.equal(
    valid.subtitle,
    '1\n00:00:00,050 --> 00:00:00,320\nA.\n\n2\n00:00:00,520 --> 00:00:00,950\nB!\n',
  );
  assert.equal(valid.words?.[0].startMs, 80);
  assert(matches(api.components.schemas.DetailedTranscription, valid));
  for (const change of [
    { start: -0.01 },
    { start: NaN },
    { end: Infinity },
    { end: 1.0001 },
    { start: 0.31 },
    { start: 0.951 },
    { start: 0.95 },
    { start: '0.4' },
    { end: 0.52001 },
    { text: 'private-key' },
    { text: 'wrong' },
    { text: '' },
  ])
    assert.throws(
      () => read({ ...transcript, segments: [segments[0], { ...segments[1], ...change }] }),
      { code: 'FORMAT' },
    );
  for (const change of [
    { text: '' },
    { text: 'Z' },
    { words: [] },
    { segments: null },
    { segments: [] },
    { words: [words[0], { ...words[1], start: 0.45 }] },
    { words: [...words].reverse() },
    { languages: [{ code: 'private-key' }] },
    { language: 9 },
    { duration: Infinity },
    { duration: -1 },
    { duration: 0.1 },
    { text: 'private-key' },
    { text: 3 },
  ])
    assert.throws(() => read({ ...transcript, ...change }), { code: 'FORMAT' });
  const split = { ...applied, timestamps: 'segment', diarization: true } as const;
  for (const speaker of ['', 'private-key', 'A\nB', null, 12])
    assert.throws(() => read({ text: 'A.', segments: [{ ...segments[0], speaker }] }, split), {
      code: 'FORMAT',
    });
  const labeled = [{ ...segments[0], speaker: 'A' }];
  assert.throws(() => read({ text: 'ABC', segments: [{ ...labeled[0], text: 'BC' }] }, split), {
    code: 'FORMAT',
  });
  assert.throws(
    () =>
      read(
        {
          text: 'A: hello\nB: bye',
          segments: [
            { ...segments[0], speaker: 'B', text: 'A: hello' },
            { ...segments[1], speaker: 'A', text: 'B: bye' },
          ],
        },
        split,
      ),
    { code: 'FORMAT' },
  );
  assert.throws(() => read({ text: 'B: A.', segments: labeled }, split), { code: 'FORMAT' });
  assert.equal(read({ text: 'A: A.', segments: labeled }, split).segments?.[0].speaker, 'A');
  assert.equal(
    read({ text: 'A: hello', segments: [{ ...labeled[0], text: 'A: hello' }] }, split).subtitle,
    '1\n00:00:00,050 --> 00:00:00,320\nA: hello\n',
  );
  assert.equal(read({ text: '', segments: [], words: [] }).subtitle, '');
  const line = read(
    { text: 'x\n\n --> <b>', segments: [{ text: 'x\n\n --> <b>', start: 0, end: 1 }] },
    { ...applied, timestamps: 'segment' },
  );
  assert.equal(line.subtitle, '1\n00:00:00,000 --> 00:00:01,000\nx --&gt; &lt;b&gt;\n');
});
