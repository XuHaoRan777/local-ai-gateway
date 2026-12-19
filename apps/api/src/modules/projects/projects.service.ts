import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { requireThat } from '@gateway/ai-core';
import { capabilitiesList } from '@gateway/contracts/catalog.ts';
import { safe } from '@api/common/sensitive.ts';
import { q, hash } from '@api/database/db.ts';
export async function token(raw: unknown) {
  const v = z
    .strictObject({
      id: z.uuid().optional(),
      name: z.string().trim().min(1).max(80).optional(),
      enabled: z.boolean().optional(),
      scopes: z.array(z.enum(capabilitiesList)).min(1).max(4).optional(),
    })
    .parse(raw);
  if (v.name) await safe(v.name);
  if (v.id) {
    await q(
      'update tokens set enabled=coalesce($1,enabled),name=coalesce($2,name),scopes=coalesce($4,scopes) where id=$3',
      [v.enabled, v.name, v.id, v.scopes],
    );
    return {};
  }
  const secret = 'ig_' + randomBytes(32).toString('hex');
  requireThat(v.name, '请输入项目名称');
  await q('insert into tokens(name,digest,scopes) values($1,$2,$3)', [
    v.name,
    hash(secret),
    v.scopes ?? ['image'],
  ]);
  return { secret };
}

export async function deleteToken(id: string) {
  await q('delete from tokens where id=$1', [z.uuid().parse(id)]);
  return {};
}
