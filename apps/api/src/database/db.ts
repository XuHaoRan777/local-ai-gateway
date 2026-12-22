import pg from 'pg';
import { readFile, writeFile, chmod } from 'node:fs/promises';
import { createHmac, createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Fault } from '@gateway/ai-core';
import { diagnostic } from '../common/diagnostic.ts';
export const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
let db: pg.Pool, key: Buffer;
export const q = async (sql: string, args: any[] = []) => (await db.query(sql, args)).rows;
export const one = async (sql: string, args: any[] = []) => (await q(sql, args))[0];
export async function transaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>,
  commit?: (client: pg.PoolClient, result: T) => Promise<void>,
) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    if (commit) await commit(client, result);
    else await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
function lostExecutorLock(): never {
  console.error('任务执行锁连接中断或超时，停止网关');
  process.exit(1);
}

export async function acquireExecutorLock(lock: pg.ClientBase) {
  lock.on('error', lostExecutorLock);
  async function probe(sql: string) {
    const deadline = setTimeout(lostExecutorLock, 10_000);
    try {
      return await lock.query(sql);
    } catch {
      lostExecutorLock();
    } finally {
      clearTimeout(deadline);
    }
  }
  // 专用会话不归还连接池。先限制孤立会话存活时间，再抢锁，连启动回包丢失也能恢复。
  await probe("set idle_session_timeout = '90s'");
  if (!(await probe('select pg_try_advisory_lock(8787001) ok')).rows[0].ok)
    throw new Fault('任务执行锁仍被占用，请检查已有进程或等待旧连接释放');
  async function heartbeat() {
    await probe('select 1');
    setTimeout(heartbeat, 20_000).unref();
  }
  setTimeout(heartbeat, 20_000).unref();
}

export async function init() {
  const { PGHOST: host, PGDATABASE: database, PGUSER: user, PGPASSWORD: password } = process.env;
  const port = Number(process.env.PGPORT);
  if (!host || !database || !user || !password || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Fault('请检查数据库连接配置 PGHOST、PGPORT、PGDATABASE、PGUSER、PGPASSWORD');
  if (['postgres', 'template0', 'template1'].includes(database)) throw new Fault('请使用网关专用数据库');
  db = new pg.Pool({
    host,
    port,
    database,
    user,
    password,
    max: 16,
    keepAlive: true,
    keepAliveInitialDelayMillis: 15_000,
    connectionTimeoutMillis: 10000,
    application_name: 'codexu-ai-gateway',
    options: '-c search_path=public',
  });
  db.on('error', () => console.error('数据库连接异常'));
  await acquireExecutorLock(await db.connect());
  // Never initialize a different database against a previous deployment's image/key volumes.
  const file = '/keys/master';
  await chmod('/keys', 0o700);
  let existing: Buffer | undefined;
  try {
    existing = await readFile(file);
  } catch (e: any) {
    if (e.code !== 'ENOENT') throw e;
  }
  await transaction(async (client) => {
    const state = (
      await client.query(`select to_regclass('public.vault') is not null
      and to_regclass('public.migrations') is not null and to_regclass('public.jobs') is not null as gateway,
      exists(select from pg_tables where schemaname='public') as populated`)
    ).rows[0];
    if (!state.gateway && (existing || state.populated))
      throw new Fault('数据库与网关不匹配，请检查专用空库和对应的本地卷');
    if (state.gateway) {
      const marker = (await client.query('select fingerprint from vault')).rows[0];
      if (!existing || !marker || existing.length !== 32 || marker.fingerprint !== hash(existing))
        throw new Fault('数据库与主密钥不匹配，请恢复对应的 keys 卷');
    }
    await client.query(await readFile('apps/api/migrations/001.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=2')).rowCount)
      await client.query(await readFile('apps/api/migrations/002.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=3')).rowCount)
      await client.query(await readFile('apps/api/migrations/003.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=4')).rowCount)
      await client.query(await readFile('apps/api/migrations/004.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=5')).rowCount)
      await client.query(await readFile('apps/api/migrations/005.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=6')).rowCount)
      await client.query(await readFile('apps/api/migrations/006.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=7')).rowCount)
      await client.query(await readFile('apps/api/migrations/007.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=8')).rowCount)
      await client.query(await readFile('apps/api/migrations/008.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=9')).rowCount)
      await client.query(await readFile('apps/api/migrations/009.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=10')).rowCount)
      await client.query(await readFile('apps/api/migrations/010.sql', 'utf8'));
    if (!(await client.query('select 1 from migrations where version=11')).rowCount)
      await client.query(await readFile('apps/api/migrations/011.sql', 'utf8'));
    key = existing ?? randomBytes(32);
    if (!existing) {
      await client.query('insert into vault values($1)', [hash(key)]);
      await writeFile(file, key, { flag: 'wx', mode: 0o600 });
    }
  });
  await q(
    "update jobs set status='needs_review',error='执行时服务重启，请核实上游账单和结果',ended=now() where status in ('submitting','running') and upstream is null",
  );
  await q(`update calls c set status='interrupted',ended=now(),code='RESTART',diagnostic=$1,
 metrics=case when job is not null and purpose in ('image_generate','image_edit') then
   coalesce(metrics,'{}') || jsonb_build_object('outputImages',
     (select cardinality(results) from jobs where id=c.job)) else metrics end
 where status='active' and (job is null or exists(select 1 from jobs j where j.id=c.job and j.ended is not null))`,
    [diagnostic('gateway', 'possible')]);
  await q(`update voice_designs set
    status=case when status='creating' then 'unknown' else status end,
    remote_deletion=case when remote_deletion='pending' then 'unknown' else remote_deletion end
    where status='creating' or remote_deletion='pending'`);
  console.log('PostgreSQL migration 011 ready');
}
// 同值重填会更换密文。持久绑定只比较同一主密钥下的目标与凭据，不保存明文。
export function voiceTargetVersion(origin: string, credential: string) {
  return createHmac('sha256', key).update(JSON.stringify(['voice-design', origin, credential])).digest('hex');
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
