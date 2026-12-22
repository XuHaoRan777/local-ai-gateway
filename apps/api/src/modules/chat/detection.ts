import { access } from '../projects/grants.ts';
import sharp from 'sharp';
import {
  detectionInput,
  detectionLimits,
  type DetectionResult,
  type PixelBox,
} from '@gateway/contracts/detection.ts';
import {
  detectionPrompt,
  Fault,
  readDetection,
  readTokenUsage,
  requireThat,
  textPlan,
} from '@gateway/ai-core';
import { acquire } from '@api/common/concurrency.ts';
import { send } from '@api/common/http.ts';
import { metered, reportedTokens } from '../billing/billing.ts';
import { decode } from '../images/storage.ts';
import { resolveModel } from '../models/models.service.ts';
import { textCapabilities } from '../models/operations.ts';
import { prepareOriginals } from './images.ts';

export function prepareFrame(data: Buffer, region?: PixelBox) {
  return decode(async () => {
    try {
      const original = sharp(data, {
        limitInputPixels: detectionLimits.maxPixels,
        failOn: 'warning',
      });
      const { orientation = 1 } = await original.metadata();
      // 独立完成转正，防止裁剪或缩放被优化到镜像之前。原文件元数据不随图片发送。
      const pixels = await original
        .autoOrient()
        .toColourspace('srgb')
        .raw()
        .toBuffer({ resolveWithObject: true });
      const { width, height, channels } = pixels.info;
      const crop = region ?? { x: 0, y: 0, width, height };
      requireThat(
        crop.x + crop.width <= width && crop.y + crop.height <= height,
        '裁剪范围超出原图',
      );
      const side = detectionLimits.maxInputSide;
      const input = await sharp(pixels.data, { raw: { width, height, channels } })
        .extract({ left: crop.x, top: crop.y, width: crop.width, height: crop.height })
        .resize(side, side, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer({ resolveWithObject: true });
      return {
        frame: {
          width,
          height,
          orientation,
          crop,
          inputWidth: input.info.width,
          inputHeight: input.info.height,
        },
        photo: { mime: 'image/png', data: input.data.toString('base64') },
      };
    } catch (error) {
      if (error instanceof Fault) throw error;
      throw new Fault('图片无效，无法处理原图');
    }
  });
}

export async function detect(
  request: string,
  raw: unknown,
  verify: boolean,
  cancelled: () => boolean,
  test?: {
    attempt: import('../capability-tests/batch.ts').Attempt;
    selection: Awaited<ReturnType<typeof resolveModel>>;
    sample: Awaited<ReturnType<typeof prepareFrame>>;
  },
) {
  const input = detectionInput.parse(raw);
  requireThat(input.source === 'vision_estimate', '尚未接入专业检测', 422, 'UNAVAILABLE');
  const { m, c, key, credentialVersion, accept, route } =
    test?.selection ?? await resolveModel(undefined, 'text', verify, undefined, 'image_detect');
  const caps = textCapabilities(m);
  requireThat(
    caps.vision && caps.responseFormats.includes('json_schema'),
    '默认模型不支持图文严格结构定位',
    422,
    'UNAVAILABLE',
  );
  const id = input.assetId.toLowerCase();
  const images = test ? undefined : await prepareOriginals([id], (data) => prepareFrame(data, input.crop));
  const { frame, photo } = test?.sample ?? images!.photos.get(id)!;
  const prompt = detectionPrompt(input, frame);
  const plan = textPlan(c, m, key, prompt, new Map([[id, photo]]));
  const stop = acquire(c);
  try {
    return await metered<DetectionResult>(
      {
        owner: access().owner,
        test: test?.attempt,
        request,
        m,
        c,
        credentialVersion,
        route,
        source: 'chat',
        purpose: 'image_detect',
        async beforeAccept(db) {
          await images?.recheck(db);
          requireThat(!cancelled(), '请求已取消', 499, 'CANCELLED');
        },
      },
      async (units, progress) => {
        progress.meter.images = 1;
        const report = (body: unknown) =>
          Object.assign(units, reportedTokens(readTokenUsage(body)));
        const body = await send(plan, c.timeout, progress, undefined, {
          report,
          structured: true,
          strictEnvelope: true,
        });
        report(body);
        const objects = progress.parse(() => readDetection(
          m.protocol === 'Responses',
          body,
          prompt,
          frame,
          key,
          photo.data,
        ));
        return {
          ...frame,
          coordinateSystem: 'pixel',
          source: 'vision_estimate',
          objects,
          usage: {
            prompt_tokens: units.input,
            completion_tokens: units.output,
            total_tokens: units.total,
          },
        };
      },
      () =>
        accept?.(
          {
            operation: 'image_detect',
            conditions: {
              source: 'vision_estimate',
              mode: input.mode,
              keypointCount: input.keypoints?.length ?? 0,
            },
          },
          cancelled,
        ),
    );
  } finally {
    stop();
  }
}
