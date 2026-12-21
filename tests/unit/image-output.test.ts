import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { preset, template, apiInputs } from '../../packages/contracts/index.ts';
import { resultSlots } from '../../packages/ai-core/src/image/index.ts';
import { evaluate, pixels } from '../../apps/api/src/modules/images/output.ts';
import { api, matches } from './public-contract.ts';

const rgba = (values: number[], width = values.length) =>
  sharp(Buffer.from(values.flatMap((a, i) => [i % 2 ? 190 : 255, 128, 0, a])), {
    raw: { width, height: values.length / width, channels: 4 },
  });

test('full-canvas alpha after all EXIF rotations and reflections, including low bits', async () => {
  const expected = [
    [1, 2, 3, 4, 5, 6],
    [3, 2, 1, 6, 5, 4],
    [6, 5, 4, 3, 2, 1],
    [4, 5, 6, 1, 2, 3],
    [1, 4, 2, 5, 3, 6],
    [4, 1, 5, 2, 6, 3],
    [6, 3, 5, 2, 4, 1],
    [3, 6, 2, 5, 1, 4],
  ];
  for (let i = 0; i < 8; i++) {
    const bytes = await rgba([1, 2, 3, 4, 5, 6], 3)
      .withMetadata({ orientation: i + 1 })
      .png()
      .toBuffer();
    const ref = await pixels(
      await rgba(expected[i], i < 4 ? 3 : 2)
        .png()
        .toBuffer(),
    );
    const { report } = await evaluate(bytes, 0, { preserveAlpha: true }, ref);
    assert.deepEqual(report.violations, []);
    assert.equal(report.width, i < 4 ? 3 : 2);
    assert.equal(report.height, i < 4 ? 2 : 3);
  }
  const deep = (n: number) =>
    sharp(new Uint16Array([0, 0, 0, n, 0, 0, 0, 65534]), {
      raw: { width: 2, height: 1, channels: 4 },
    })
      .toColourspace('rgb16')
      .png()
      .toBuffer();
  const ref = await pixels(await deep(1));
  assert.equal(ref.values.semiTransparentRatio, 1);
  assert.deepEqual(
    (await evaluate(await deep(2), 0, { preserveAlpha: true }, ref)).report.violations,
    ['alpha'],
  );
  assert.deepEqual(
    (await evaluate(await deep(1), 0, { preserveAlpha: true }, ref)).report.violations,
    [],
  );
});

test('equivalent 8-bit and 16-bit alpha must match exactly across bit depths', async () => {
  const ref = await pixels(await rgba([1, 128, 255]).png().toBuffer());
  const deep = (middle: number) =>
    sharp(new Uint16Array([0, 0, 0, 257, 0, 0, 0, middle, 0, 0, 0, 65535]), {
      raw: { width: 3, height: 1, channels: 4 },
    })
      .toColourspace('rgb16')
      .png()
      .toBuffer();
  for (const n of [32896, 32895, 32768]) {
    const { report } = await evaluate(await deep(n), 0, { preserveAlpha: true }, ref);
    assert.deepEqual(report.violations, n === 32896 ? [] : ['alpha']);
  }
  for (const space of ['b-w', 'grey16']) {
    const gray = await rgba([1, 128, 255]).toColourspace(space).png().toBuffer();
    assert.deepEqual((await evaluate(gray, 0, { preserveAlpha: true }, ref)).report.violations, []);
  }
});

test('actual codecs, false transparency, damaged data, composition and size mismatch', async () => {
  const source = await rgba([0, 128, 255]).png().toBuffer();
  const ref = await pixels(source);
  for (const file of [
    await rgba([255, 255]).png().toBuffer(),
    await rgba([0, 0]).png().toBuffer(),
    await rgba([0, 255]).removeAlpha().png().toBuffer(),
    await rgba([0, 255]).jpeg().toBuffer(),
    await rgba([1, 128]).webp().toBuffer(),
  ]) {
    const { report } = await evaluate(
      file,
      0,
      { background: 'transparent', preserveSize: true },
      ref,
    );
    assert.deepEqual(report.violations, ['transparency', 'size']);
  }
  const disguised = await evaluate(await rgba([0, 255]).webp().toBuffer(), 0, {
    outputFormat: 'png',
  });
  assert.equal(disguised.report.format, 'webp');
  assert.deepEqual(disguised.report.violations, ['format']);
  assert.deepEqual((await evaluate(source.subarray(0, -4), 0, {})).report.violations, ['invalid']);
  const { report, data } = await evaluate(source, 0, { background: 'solid', color: '#1249FA' });
  assert.deepEqual(report.violations, []);
  assert.equal(report.hasAlpha, false);
  const rgb = await sharp(data).raw().toBuffer();
  assert.deepEqual([...rgb.subarray(0, 3)], [18, 73, 250]);
  assert.deepEqual([...rgb.subarray(6)], [255, 128, 0]);
  assert(Math.abs(rgb[3] - 104) <= 1);
});

test('unmatched alternatives, missing children and bad entries retain source positions', () => {
  const t = preset('OpenAI');
  assert.deepEqual(resultSlots(t, { data: [{}, { url: 'img' }, { url: null }, {}, { url: '' }] }), [
    undefined,
    'img',
    null,
    undefined,
    '',
  ]);
  assert.deepEqual(resultSlots(t, { data: [{ url: 'second', b64_json: 'first' }] }), [
    'first',
    'second',
  ]);
  for (const path of [
    'prompt',
    'prompt.x',
    'size',
    'image',
    'image.a',
    'params',
    'params.key',
    'params.key.n',
  ]) {
    assert(
      !template.safeParse({
        ...t,
        fixed: { 'params.key': 1 },
        output: {
          generate: {
            background: path,
            combinations: [{ background: 'auto' }],
          },
        },
      }).success,
    );
  }
  for (const output of [
    { preserveAlpha: false },
    { background: 'solid' },
    { outputFormat: 'jpeg', background: 'transparent' },
    { color: '#ffffff' },
    { bad: 1 },
    { background: 'solid', color: '#ccffaa', outputFormat: 'webp' },
    null,
  ]) {
    const body = { prompt: 'qa', output };
    assert(!apiInputs.image.safeParse(body).success);
    assert(!matches(api.components.schemas.Input, body));
  }
});

test('a sibling of an inline image array can be mapped without overwriting its contents', () => {
  const t = preset('Qwen Image');
  for (const outputFormat of ['input.format', 'input', 'input.messages', 'input.messages.format']) {
    const edit = { outputFormat, combinations: [{ outputFormat: 'png' }] };
    assert.equal(
      template.safeParse({ ...t, output: { edit } }).success,
      outputFormat === 'input.format',
    );
  }
});
