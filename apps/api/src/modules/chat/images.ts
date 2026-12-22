import { readFile, stat } from 'node:fs/promises';
import type { PoolClient } from 'pg';
import { requireThat, type Photo } from '@gateway/ai-core';
import { visionLimits } from '@gateway/contracts/operations.ts';
import { q } from '@api/database/db.ts';
import { inspect } from '../images/storage.ts';

type Asset = { id: string; path: string; mime: string; bytes: number };
async function originals(owner: string, ids: string[], db?: PoolClient): Promise<Asset[]> {
  const sql = `select id,path,mime,bytes from assets
    where owner=$2 and hidden=false and id=any($1::uuid[]) order by id`;
  const args = [ids, owner];
  const rows: Asset[] = db ? (await db.query(sql + ' for share', args)).rows : await q(sql, args);
  requireThat(rows.length === ids.length, '文件不存在', 404, 'NOT_FOUND');
  return rows;
}

export function chatImages(owner: string, refs: string[]) {
  return prepareOriginals<Photo>(owner, refs, async (data, mime) => ({ mime, data: data.toString('base64') }));
}

export async function prepareOriginals<T>(
  owner: string,
  refs: string[],
  prepare: (data: Buffer, mime: string) => Promise<T>,
) {
  requireThat(refs.length <= visionLimits.maxImages, '图片最多 4 张');
  const ids = [...new Set(refs)];
  const rows = await originals(owner, ids);
  const photos = new Map<string, T>();
  let total = 0;
  for (const { id, path, mime, bytes } of rows) {
    requireThat(
      path === 'original/' + id || path === 'result/' + id,
      '文件不存在',
      404,
      'NOT_FOUND',
    );
    const file = '/images/' + path;
    const info = await stat(file).catch(() => null);
    requireThat(info && info.isFile(), '本地文件缺失，请检查图片卷', 410, 'MISSING');
    total += info.size * refs.filter((ref) => ref === id).length;
    requireThat(
      info.size <= visionLimits.maxBytes && total <= visionLimits.maxTotalBytes,
      '图片超过大小限制',
    );
    const data = await readFile(file).catch(() => null);
    requireThat(data, '本地文件缺失，请检查图片卷', 410, 'MISSING');
    requireThat(
      data.length === bytes &&
        data.length === info.size &&
        (await inspect(data, true)).mime === mime,
      '图片无效',
    );
    photos.set(id, await prepare(data, mime));
  }
  // 原图写入后不可变。受理时再次核对可见性，防止与清理并发。
  return {
    photos,
    recheck: async (db: PoolClient) => {
      const current = await originals(owner, ids, db);
      requireThat(
        current.every(
          (row, i) =>
            row.path === rows[i].path && row.mime === rows[i].mime && row.bytes === rows[i].bytes,
        ),
        '图片已变更',
      );
    },
  };
}
