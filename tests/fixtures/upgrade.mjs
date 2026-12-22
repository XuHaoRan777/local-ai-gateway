// 仅在空 QA 库中演练真实迁移并回滚，随后网关照常从空库启动。重启不触碰已有数据。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.PGHOST, 'db');
assert.equal(process.env.PGDATABASE, 'studio_qa');
// 只改变本轮 QA 容器进程的时间读数，重启复原。覆盖配对、会话和实时票据同时过期。
process.once('SIGUSR2', () => {
  const now = Date.now;
  Date.now = () => now() + 8 * 3600_000 + 1;
});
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
    await migrate('006');
    await db.query(`insert into tokens(name,digest) values('同名','retired');
      insert into assets values(gen_random_uuid(),'studio','qa','image/png',42);
      insert into budgets values('local',0);
      insert into connections values(gen_random_uuid(),'{}',null);
      insert into models select 'qa',id,'{}' from connections;
      insert into prices(alias,rate) values('qa','{}')`);
    const history = () => Promise.all(['tokens','jobs','assets','calls','budgets','prices']
      .map(async t => (await db.query('select * from '+t)).rows));
    const saved = await history();
    await migrate('007');
    assert.deepEqual(await history(), saved);
    assert.deepEqual((await db.query('select isolated from project_access')).rows, [{ isolated: false }]);
    assert.equal((await db.query('select * from projects')).rowCount, 0);
    console.log('QA migration 006 to 007 preserved all historical spaces and disabled isolation');
    const project = (await db.query("insert into projects(name) values('甲') returning *")).rows;
    await db.query("insert into purpose_defaults values('vision','qa')");
    await migrate('008');
    assert.deepEqual(await history(), saved);
    assert.deepEqual((await db.query('select * from projects')).rows, project);
    assert.deepEqual((await db.query('select * from purpose_defaults')).rows,
      [{ purpose: 'vision', alias: 'qa' }]);
    assert.equal((await db.query('select * from project_purpose_defaults')).rowCount, 0);
    console.log('QA migration 007 to 008 preserved projects and inherited all global defaults');
  }
} finally {
  await db.query('rollback');
  await db.end();
}
