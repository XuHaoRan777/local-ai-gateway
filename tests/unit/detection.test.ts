import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { detectionInput } from '../../packages/contracts/detection.ts';
import { detectionPrompt, readDetection } from '../../packages/ai-core/src/text/detection.ts';
import { prepareFrame } from '../../apps/api/src/modules/chat/detection.ts';
import { api, matches } from './public-contract.ts';

const input = {
  assetId: randomUUID(),
  mode: 'subject',
  source: 'vision_estimate',
  keypoints: ['中心'],
} as const;
const near = (x: number, y: number) => assert(Math.abs(x - y) <= 0.000001, x + ' vs ' + y);

test('eight EXIF orientations: asymmetric pixel labels, nonzero crop, different x/y rounding and boundary coordinates', async () => {
  // 原始像素左上、右上、左下、右下分别为红、绿、蓝、白。
  const corners = ['RGBW', 'GRWB', 'WBGR', 'BWRG', 'RBGW', 'BRWG', 'WGBR', 'GWRB'];
  const letters = ['R', 'G', 'B', 'W'];
  const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffffff'];
  const width = 2106,
    height = 1278;
  const src = await sharp({ create: { width, height, channels: 3, background: 'black' } })
    .composite(
      colors.map((background, i) => ({
        input: {
          create: { width: width / 2, height: height / 2, channels: 3 as const, background },
        },
        left: i % 2 ? width / 2 : 0,
        top: i >= 2 ? height / 2 : 0,
      })),
    )
    .png()
    .toBuffer();
  for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const file = await sharp(src).withMetadata({ orientation }).png().toBuffer();
    const [w, h] = orientation <= 4 ? [width, height] : [height, width];
    const crop = { x: 13, y: 31, width: w - 53, height: h - 71 };
    const { frame, photo } = await prepareFrame(file, crop);
    assert.deepEqual(
      [frame.width, frame.height, frame.orientation, frame.crop],
      [w, h, orientation, crop],
    );
    const { inputWidth: a, inputHeight: b } = frame;
    assert.equal(Math.max(a, b), 1600);
    const { data, info } = await sharp(Buffer.from(photo.data, 'base64'))
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [a, b]);
    const names = [0, a - 1, a * (b - 1), a * b - 1].map(
      (i) =>
        letters[
          colors.indexOf(
            '#' + data.subarray(i * info.channels, i * info.channels + 3).toString('hex'),
          )
        ],
    );
    assert.equal(names.join(''), corners[orientation - 1]);
    const prompt = detectionPrompt(detectionInput.parse(input), frame);
    const item = {
      label: '区域',
      bbox: { left: 0, top: 2.125, right: a, bottom: b },
      keypoints: [{ name: '中心', x: 73.5, y: 65.375 }],
    };
    const check = (content: string) =>
      readDetection(
        false,
        { choices: [{ finish_reason: 'stop', message: { content } }] },
        prompt,
        frame,
        'test-credential',
        photo.data,
      );
    const text = JSON.stringify({ objects: [item] });
    const [obj] = check(text);
    if (orientation === 1) {
      const [system, user] = prompt.messages;
      assert(
        typeof system.content === 'string' &&
          Array.isArray(user.content) &&
          user.content[1].type === 'text',
      );
      for (const label of [system.content, user.content[1].text, photo.data, 'test-credential']) {
        assert.throws(() => check(JSON.stringify({ objects: [{ ...item, label }] })), {
          code: 'FORMAT',
        });
      }
    }
    // 框可贴右下边界，点必须位于半开区间内。
    for (const [x, y] of [
      [a, 10],
      [10, b],
    ]) {
      const outside = { ...item, keypoints: [{ name: '中心', x, y }] };
      assert.throws(() => check(JSON.stringify({ objects: [outside] })), { code: 'FORMAT' });
    }
    near(obj.bbox.x, 13);
    near(obj.bbox.y, 31 + (2.125 / b) * crop.height);
    near(obj.bbox.width, crop.width);
    near(obj.bbox.height, (1 - 2.125 / b) * crop.height);
    near(obj.keypoints[0].x, 13 + (73.5 / a) * crop.width);
    near(obj.keypoints[0].y, 31 + (65.375 / b) * crop.height);
    assert.throws(() => check(text.replace('"x":73.5', '"x":' + a + '.00000000000000001')), {
      code: 'FORMAT',
    });
  }
  const small = await prepareFrame(src, { x: width / 2, y: height / 2, width: 120, height: 60 });
  assert.deepEqual(
    [small.frame.orientation, small.frame.inputWidth, small.frame.inputHeight],
    [1, 120, 60],
  );
  assert.deepEqual(
    [...(await sharp(Buffer.from(small.photo.data, 'base64')).raw().toBuffer())].every(
      (n) => n === 255,
    ),
    true,
  );
});

test('OpenAPI and detection input agree on target/point constraints', () => {
  for (const [extra, ok] of [
    [{}, true],
    [{ mode: 'multiple' }, true],
    [{ target: 'x' }, false],
    [{ mode: 'target' }, false],
    [{ mode: 'target', target: 'x'.repeat(256) }, true],
    [{ keypoints: ['a', 'a'] }, false],
    [{ keypoints: [' '] }, false],
    [{ keypoints: Array.from({ length: 32 }, (_, i) => String(i)) }, true],
    [{ model: 'custom' }, false],
    [{ source: 'detector' }, true],
    [{ source: 'auto' }, false],
  ] as const) {
    const body = { ...input, ...extra };
    assert.equal(detectionInput.safeParse(body).success, ok);
    assert.equal(matches(api.components.schemas.DetectionInput, body), ok);
  }
});

test('conflicting envelope signals never count as an empty detection', () => {
  const frame = {
    width: 200,
    height: 150,
    orientation: 1,
    inputWidth: 200,
    inputHeight: 150,
    crop: { x: 0, y: 0, width: 200, height: 150 },
  };
  const prompt = detectionPrompt(detectionInput.parse(input), frame);
  const content = '{"objects":[]}';
  const choice = { message: { content }, finish_reason: 'stop' };
  const message = {
    type: 'message',
    status: 'completed',
    content: [{ type: 'output_text', text: content }],
  };
  for (const [flag, code] of [
    [{ type: 'refusal' }, 'FORMAT'],
    [{ status: 'incomplete' }, 'INCOMPLETE'],
    [{ finish_reason: 'length' }, 'INCOMPLETE'],
    [{ incomplete_details: { reason: 'max_output_tokens' } }, 'INCOMPLETE'],
  ] as const) {
    const part = { ...message.content[0], ...flag };
    const output = [{ ...message, content: [part] }];
    assert.throws(
      () => readDetection(true, { status: 'completed', output }, prompt, frame, '', ''),
      {
        code,
      },
    );
    assert.throws(
      () =>
        readDetection(
          false,
          { choices: [{ ...choice, message: { content, ...flag } }] },
          prompt,
          frame,
          '',
          '',
        ),
      { code },
    );
    assert.throws(
      () => readDetection(false, { choices: [{ ...choice, ...flag }] }, prompt, frame, '', ''),
      { code },
    );
  }
});

test('UTF-16 boundaries include both halves of supplementary characters', () => {
  for (const n of [0, 1]) {
    const target = '🌍'.repeat(128) + 'x'.repeat(n);
    const keypoints = ['🌍'.repeat(32) + 'x'.repeat(n)];
    assert.equal(detectionInput.safeParse({ ...input, mode: 'target', target }).success, !n);
    assert.equal(detectionInput.safeParse({ ...input, keypoints }).success, !n);
  }
});
