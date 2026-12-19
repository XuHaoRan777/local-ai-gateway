import pg from 'pg';
import { readFile, writeFile, chmod } from 'node:fs/promises';
import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Fault } from '../../packages/image-core/index.ts';
export const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
let db: pg.Pool, key: Buffer;
export const q = async (sql: string, args: any[] = []) => (await db.query(sql, args)).rows;
export const one = async (sql: string, args: any[] = []) => (await q(sql, args))[0];
export async function transaction<T>(fn: (client: pg.PoolClient) => Promise<T>) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
export async function init() {
  db = new pg.Pool({
    host: 'db',
    database: 'studio',
    user: 'studio',
    password: (await readFile('/bootstrap/password', 'utf8')).trim(),
    max: 16,
  });
  db.on('error', () => console.error('数据库连接异常'));
  const lock = await db.connect();
  lock.on('error', () => process.exit(1));
  if (!(await lock.query('select pg_try_advisory_lock(8787001) ok')).rows[0].ok)
    throw new Error('已有任务执行进程');
  await transaction(async (client) => {
    await client.query(await readFile('apps/api/001.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=2')).rowCount)
      await client.query(await readFile('apps/api/002.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=3')).rowCount)
      await client.query(await readFile('apps/api/003.sql', 'utf8'));
  });
  const marker = await one('select * from vault');
  const file = '/keys/master';
  await chmod('/keys', 0o700);
  try {
    key = await readFile(file);
  } catch (e: any) {
    if (
      marker ||
      e.code !== 'ENOENT' ||
      (await one('select id from connections where secret is not null limit 1'))
    )
      throw new Fault('主密钥丢失，请从对应备份恢复 keys 卷');
    key = randomBytes(32);
    await writeFile(file, key, { flag: 'wx', mode: 0o600 });
  }
  if (key.length !== 32 || (marker && marker.fingerprint !== hash(key)))
    throw new Fault('主密钥不匹配，请恢复对应的 keys 卷');
  if (!marker) await q('insert into vault values($1)', [hash(key)]);
  await q(
    "update jobs set status='needs_review',error='执行时服务重启，请核实上游账单和结果',ended=now() where status in ('submitting','running') and upstream is null",
  );
  await q(`update calls c set status='interrupted',ended=now(),code='RESTART'
 where status='active' and (job is null or exists(select 1 from jobs j where j.id=c.job and j.ended is not null))`);
  console.log('PostgreSQL migration 003 ready');
}
export function encrypt(s: string, id: string) {
  const iv = randomBytes(12),
    ctx = createCipheriv('aes-256-gcm', key, iv);
  ctx.setAAD(Buffer.from(id));
  const data = Buffer.concat([ctx.update(s, 'utf8'), ctx.final()]);
  return Buffer.concat([iv, ctx.getAuthTag(), data]).toString('base64');
}
export function decrypt(s: string | null, id: string) {
  if (!s) return '';
  const b = Buffer.from(s, 'base64'),
    ctx = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  ctx.setAAD(Buffer.from(id));
  ctx.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([ctx.update(b.subarray(28)), ctx.final()]).toString();
}
