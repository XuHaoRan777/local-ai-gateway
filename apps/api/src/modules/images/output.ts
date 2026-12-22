import sharp from 'sharp';
import type { ImageOutput, ImageReport } from '@gateway/contracts/image-output.ts';
import { requireThat, resultSlots, type Fault } from '@gateway/ai-core';
import type { Template } from '@gateway/contracts';
import { one, q } from '@api/database/db.ts';
import { download } from '@api/common/http.ts';
import { decode, inspect, save } from './storage.ts';
import { readFile, stat } from 'node:fs/promises';
import { editLimits } from '@gateway/contracts/operations.ts';

type Measurements = Required<
  Pick<
    ImageReport,
    'format' | 'width' | 'height' | 'hasAlpha' | 'transparentRatio' | 'semiTransparentRatio'
  >
>;
type Canvas = { values: Measurements; alpha?: Buffer };

export async function pixels(data: Buffer): Promise<Canvas> {
  await inspect(data, true);
  return decode(async () => {
    const image = sharp(data, {
      failOn: 'warning',
      limitInputPixels: editLimits.maxPixels,
    }).timeout({ seconds: 10 });
    const { format, hasAlpha, depth, space } = await image.metadata();
    requireThat(format === 'png' || format === 'jpeg' || format === 'webp', '图片无效');
    // 保持原色彩空间及位深。libvips 转 rgb16 时对 Alpha 的缩放不一定精确。
    const deep = depth === 'ushort';
    const {
      data: channel,
      info: { width, height },
    } = await image
      .autoOrient()
      .toColourspace(space)
      .extractChannel(hasAlpha ? 'alpha' : 0)
      .raw({ depth: deep ? 'ushort' : 'uchar' })
      .toBuffer({ resolveWithObject: true });
    const total = width * height;
    let transparent = 0,
      semi = 0;
    let alpha: Buffer | undefined;
    if (hasAlpha) {
      alpha = deep ? channel : Buffer.allocUnsafe(total * 2);
      const samples = new Uint16Array(alpha.buffer, alpha.byteOffset, total);
      for (let i = 0; i < total; i++) {
        if (!deep) samples[i] = channel[i] * 257;
        if (!samples[i]) transparent++;
        else if (samples[i] < 65535) semi++;
      }
    }
    return {
      values: {
        format,
        width,
        height,
        hasAlpha,
        transparentRatio: transparent / total,
        semiTransparentRatio: semi / total,
      },
      alpha,
    };
  });
}

// 复用静态原图的文件归属、字节与 MIME 校验，第一张始终以请求顺序为准。
export async function baseline(
  id: string,
  owner: string,
  output: ImageOutput,
  locked?: { path: string; bytes: number; mime: string },
) {
  const row =
    locked ??
    (await one("select path,bytes,mime from assets where id=$1 and owner=$2 and not hidden", [
      id, owner,
    ]));
  requireThat(
    row && (row.path === 'original/' + id || row.path === 'result/' + id),
    '文件不存在',
    404,
    'NOT_FOUND',
  );
  const path = '/images/' + row.path;
  const info = await stat(path).catch(() => null);
  requireThat(info && info.isFile(), '本地文件缺失，请检查图片卷', 410, 'MISSING');
  requireThat(info.size <= editLimits.maxBytes && info.size === row.bytes, '基准图片无效');
  const data = await readFile(path).catch(() => null);
  requireThat(data, '本地文件缺失，请检查图片卷', 410, 'MISSING');
  const ref = await pixels(data).catch(() => null);
  requireThat(
    data.length === row.bytes && 'image/' + ref?.values.format === row.mime,
    '基准图片无效',
  );
  requireThat(ref, '基准图片无效');
  requireThat(!output.preserveAlpha || ref.alpha, '基准图片没有 Alpha 通道');
  return ref;
}

export async function evaluate(data: Buffer, index: number, output: ImageOutput, ref?: Canvas) {
  const report: ImageReport = { index, source: 'native', violations: [] };
  const errors = report.violations;
  const original = await pixels(data).catch(() => null);
  if (!original) {
    errors.push('invalid');
    return { report, data };
  }
  const { values: v, alpha } = original;
  Object.assign(report, v);
  const solid = output.background === 'solid';
  if (!solid && output.outputFormat && v.format !== output.outputFormat) errors.push('format');
  if (
    (solid || output.background === 'transparent') &&
    !(v.transparentRatio > 0 && v.transparentRatio < 1)
  )
    errors.push('transparency');
  if (
    (output.preserveSize || output.preserveAlpha) &&
    (v.width !== ref?.values.width || v.height !== ref.values.height)
  )
    errors.push('size');
  if (output.preserveAlpha && (!ref?.alpha || !alpha?.equals(ref.alpha) || errors.includes('size')))
    errors.push('alpha');
  if (solid && !errors.length) {
    try {
      const result = await decode(() =>
        sharp(data)
          .autoOrient()
          .pipelineColourspace('srgb')
          .flatten({ background: output.color! })
          .png()
          .toBuffer(),
      );
      const { values } = await pixels(result);
      if (
        values.format !== 'png' ||
        values.hasAlpha ||
        values.width !== v.width ||
        values.height !== v.height
      )
        throw new Error();
      Object.assign(report, values, { source: 'composite' });
      return { report, data: result };
    } catch {
      errors.push('composition');
    }
  }
  return { report, data };
}

export type OutputState = { request: ImageOutput; reports: ImageReport[] };

export async function deliver(
  job: {
    id: string;
    owner: string;
    output: OutputState;
    refs: string[];
    params: { count: number };
  },
  template: Template,
  response: unknown,
  countTransfer: import('@api/common/diagnostic.ts').TransferCounter,
  confirmed: () => void,
) {
  const { request, reports } = job.output;
  const slots = resultSlots(template, response);
  const ref =
    request.preserveSize || request.preserveAlpha
      ? await baseline(job.refs[0], job.owner, request)
      : undefined;
  const count = Math.max(job.params.count, slots.length, ...reports.map((r) => r.index + 1));
  for (let index = 0; index < count; index++) {
    if (reports.some((r) => r.index === index)) continue;
    const raw = slots[index];
    let report: ImageReport = { index, source: 'native', violations: ['missing'] };
    if (raw != null && raw !== '') {
      report.violations = ['invalid'];
      if (typeof raw === 'string') {
        const bytes = await download(raw, countTransfer).catch((e: Fault) => {
          if (/^https?:/i.test(raw) && e.code !== 'LIMIT') report.violations = ['download'];
        });
        if (bytes) {
          const checked = await evaluate(bytes, index, request, ref);
          report = checked.report;
          if (report.format) confirmed();
          if (!report.violations.length) {
            try {
              const { assetId } = await save(checked.data, job.owner, job.id, report);
              reports.push({ ...report, assetId });
              continue;
            } catch {
              // COMMIT 可能已经生效而回执丢失。等待原事务释放行锁，以落库的报告为准。
              const row = await one(
                "select output->'reports' as reports from jobs where id=$1 for update",
                [job.id],
              );
              const persisted = row.reports.find((entry: ImageReport) => entry.index === index);
              if (persisted) {
                reports.push(persisted);
                continue;
              }
              report.violations.push('storage');
            }
          }
        }
      }
    }
    await q(
      "update jobs set output=jsonb_insert(output,'{reports,-1}',$2::jsonb,true) where id=$1",
      [job.id, report],
    );
    reports.push(report);
  }
  const saved = reports.filter((r) => r.assetId).length;
  const unknown = reports.some((r) =>
    r.violations.some((v) => v === 'download' || v === 'storage'),
  );
  const missing = reports.some((r) => r.violations.includes('missing'));
  return {
    status: saved
      ? 'succeeded'
      : unknown || reports.every((r) => r.violations.includes('missing'))
        ? 'needs_review'
        : 'failed',
    message:
      saved === count
        ? null
        : '已保存 ' +
          saved +
          ' 张，' +
          (unknown ? '下载或保存失败' : missing ? '上游缺图' : '输出不合格') +
          '，请查看逐张报告',
    incomplete: !unknown && saved !== count,
  };
}
