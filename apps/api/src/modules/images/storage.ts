import { access, authorizedTransaction } from '../projects/grants.ts';
import type { ImageReport } from '@gateway/contracts/image-output.ts';
import { editLimits } from '@gateway/contracts/operations.ts';
import { mkdir, readFile, rename, rm, writeFile, readdir, stat } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import limit from 'p-limit';
import { Fault, requireThat } from '@gateway/ai-core';
import { one, transaction } from '@api/database/db.ts';
const root = '/images/';
export const decode = limit(2);
sharp.cache(false);
export async function prepare() {
  for (const dir of ['tmp', 'original', 'result', 'thumb'])
    await mkdir(root + dir, { recursive: true });
  for (const dir of ['tmp', 'original', 'result', 'thumb']) {
    for (const name of await readdir(root + dir)) {
      if (!/^[0-9a-f-]{36}(\.webp)?$/.test(name)) continue;
      if (dir === 'tmp' || !(await one('select id from assets where id=$1', [name.split('.')[0]])))
        await rm(root + dir + '/' + name, { force: true });
    }
  }
}
// libvips 可能只解码 APNG 的首帧，按 PNG 块边界查动画控制块。
function staticPng(data: Buffer) {
  for (let pos = 8; pos + 12 <= data.length;) {
    const type = data.toString('latin1', pos + 4, pos + 8);
    const length = data.readUInt32BE(pos);
    const end = pos + 8 + length;
    if (
      type === 'acTL' ||
      end + 4 > data.length ||
      crc32(data.subarray(pos + 4, end)) !== data.readUInt32BE(end)
    )
      return false;
    if (type === 'IEND') return length === 0 && pos + 12 === data.length;
    pos += 12 + length;
  }
  return false;
}

export async function inspect(data: Buffer, strict = false) {
  return decode(async () => {
    try {
      requireThat(data.length <= editLimits.maxBytes, '图片超过 12 MB');
      const img = sharp(data, {
        limitInputPixels: editLimits.maxPixels,
        failOn: strict ? 'warning' : 'error',
        animated: true,
      }).timeout({
        seconds: 10,
      });
      const meta = await img.metadata();
      requireThat(
        editLimits.formats.includes(meta.format) && !(meta.pages && meta.pages > 1),
        '仅支持静态 PNG、JPEG、WebP',
      );
      if (strict && meta.format === 'png') requireThat(staticPng(data), '图片无效');
      if (strict && meta.format === 'jpeg') {
        // 缩略图解码可能容忍缺失的 EOI，且 EXIF 内嵌预览本身也可能有结束标记。
        const scan = data.lastIndexOf(Buffer.from([0xff, 0xda]));
        requireThat(
          scan >= 0 && data.indexOf(Buffer.from([0xff, 0xd9]), scan + 2) >= 0,
          '图片无效',
        );
      }
      if (strict && meta.format === 'webp')
        requireThat(data.readUInt32LE(4) + 8 === data.length, '图片无效');
      const thumb = await img
        .rotate()
        .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
        .webp()
        .toBuffer();
      return { mime: 'image/' + meta.format, thumb };
    } catch {
      throw new Fault('图片无效，请使用 12 MB、3200 万像素以内的静态 PNG、JPEG 或 WebP');
    }
  });
}
export async function save(
  data: Buffer, owner: string, job?: string, report?: ImageReport, confirmed?: () => void,
) {
  const id = randomUUID(),
    { mime, thumb } = await inspect(data),
    path = (job ? 'result/' : 'original/') + id;
  confirmed?.();
  if (!job) access();
  try {
    for (const [file, bytes] of [
      [path, data],
      ['thumb/' + id + '.webp', thumb],
    ] as const) {
      const tmp = root + 'tmp/' + file.split('/')[1];
      await writeFile(tmp, bytes, { flag: 'wx' });
      await rename(tmp, root + file);
    }
    await (job ? transaction : authorizedTransaction)(async (db) => {
      await db.query('insert into assets(id,owner,path,mime,bytes) values($1,$2,$3,$4,$5)', [
        id,
        owner,
        path,
        mime,
        data.length,
      ]);
      if (job && report)
        await db.query(
          `update jobs set results=array_append(results,$1::uuid),
          output=jsonb_insert(output,'{reports,-1}',$3::jsonb,true) where id=$2`,
          [id, job, { ...report, assetId: id }],
        );
      else if (job)
        await db.query('update jobs set results=array_append(results,$1::uuid) where id=$2', [
          id,
          job,
        ]);
    });
  } catch (error) {
    if (error instanceof Fault && error.status === 403)
      await Promise.all(
        [path, 'thumb/' + id + '.webp'].map((file) => rm(root + file, { force: true })),
      );
    throw error;
  }
  return { assetId: id, mime };
}
export async function findFile(id: string, owner: string, thumb = false) {
  const row = await one(
    "select path,mime from assets where id=$1 and owner=$2 and ($2='studio' or not hidden)",
    [id, owner],
  );
  requireThat(row, '文件不存在', 404, 'NOT_FOUND');
  const path = root + (thumb ? 'thumb/' + id + '.webp' : row.path);
  requireThat(await stat(path).catch(() => null), '本地文件缺失，请检查图片卷', 410, 'MISSING');
  return { path, mime: thumb ? 'image/webp' : row.mime };
}
export async function photo(id: string, owner: string) {
  const { mime, path } = await findFile(id, owner);
  return { mime, data: (await readFile(path)).toString('base64') };
}
export async function removeResult(id: string) {
  const files = await authorizedTransaction(async (db) => {
    const job = (
      await db.query(
        "select * from jobs where owner='studio' and $1=any(results) and ended is not null for update",
        [id],
      )
    ).rows[0];
    requireThat(job, '作品不存在或仍在生成', 404);
    const last = job.results.length === 1;
    await db.query(
      "update jobs set results=array_remove(results,$1),refs=case when $3 then '{}'::uuid[] else refs end where id=$2",
      [id, job.id, last],
    );
    await db.query('update assets set hidden=true where id=$1', [id]);
    const ids = last ? [id, ...job.refs] : [id];
    await db.query('select id from assets where id=any($1) order by id for update', [ids]);
    return (
      await db.query(
        "delete from assets a where id=any($1) and (hidden or path like 'original/%') and not exists(select 1 from jobs where refs @> array[a.id]) returning id,path",
        [ids],
      )
    ).rows;
  });
  for (const f of files)
    await Promise.all([
      rm(root + f.path, { force: true }),
      rm(root + 'thumb/' + f.id + '.webp', { force: true }),
    ]);
  return { retained: !files.some((x) => x.id === id) };
}
export async function collect() {
  const files = await transaction(async (db) => {
    const potential = await db.query(
      "select id from assets where path like 'original/%' and created<now()-interval '7 days' and not exists(select 1 from jobs where refs @> array[assets.id]) limit 200 for update skip locked",
    );
    return (
      await db.query(
        'delete from assets a where id=any($1) and not exists(select 1 from jobs where refs @> array[a.id]) returning id,path',
        [potential.rows.map((x) => x.id)],
      )
    ).rows;
  });
  for (const f of files) {
    await rm(root + f.path, { force: true });
    await rm(root + 'thumb/' + f.id + '.webp', { force: true });
  }
}
