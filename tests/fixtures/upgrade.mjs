// 仅在空 QA 库中演练真实迁移并回滚，随后网关照常从空库启动。重启不触碰已有数据。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.PGHOST, 'db');
assert.equal(process.env.PGDATABASE, 'studio_qa');
const db = new pg.Client();
await db.connect();
try {
  await db.query('begin');
  if (!(await db.query("select 1 from pg_tables where schemaname='public'")).rowCount) {
    const migrate = async (version) =>
      db.query(await readFile('apps/api/migrations/' + version + '.sql', 'utf8'));
    for (const version of ['001', '002', '003']) await migrate(version);
    const {
      rows: [before],
    } = await db.query(`
      insert into jobs(owner,hash,idem,params,model,conn,refs,status,usage)
      values('local','digest','existing','{"prompt":"qa"}','{}','{}','{}','failed','{"total":42}')
      returning *`);
    await migrate('004');
    const {
      rows: [after],
    } = await db.query('select * from jobs');
    assert.deepEqual(after, { ...before, output: null });
    console.log('QA migration 003 to 004 preserved historical job');
    const { rows: [call] } = await db.query(`
      insert into calls(request,job,owner,project,vendor,connection,alias,upstream,kind,source,
                        started,month,ended,status,code,units)
      select gen_random_uuid(),id,owner,'historic','qa','qa','qa','qa','image','image',
             now(),'2025-01',now(),'failed','RESULT','{"input":0,"total":42}' from jobs
      returning *`);
    await migrate('005');
    assert.deepEqual((await db.query('select * from calls')).rows, [{ ...call, diagnostic: null }]);
    assert.deepEqual((await db.query('select * from jobs')).rows, [after]);
    console.log('QA migration 004 to 005 preserved historical call without diagnostics');
  }
} finally {
  await db.query('rollback');
  await db.end();
}
