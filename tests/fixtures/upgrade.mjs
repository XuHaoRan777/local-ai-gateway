// 仅在空 QA 库中演练真实迁移并回滚，随后网关照常从空库启动。重启不触碰已有数据。
import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.PGHOST, 'db');
assert.equal(process.env.PGDATABASE, 'studio_qa');
// 只观察 QA 请求在网关一侧的断开。用随机标识区分相邻用例，不保存请求内容。
const closed = '/tmp/qa-disconnected';
writeFileSync(closed, '');
function watchClose(request, connection) {
  const id = request.headers['x-qa-disconnect'];
  if (typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)) {
    connection.once('close', () => {
      if (request.headers.upgrade || !connection.writableEnded) writeFileSync(closed, id);
    });
  }
}
const observed = new WeakSet();
channel('http.server.request.start').subscribe(({ request, response, server = request.socket.server }) => {
  watchClose(request, response);
  // 健康检查先于测试握手。升级后的连接不再有 HTTP 响应对象。
  if (server && !observed.has(server) && server.listenerCount('upgrade')) {
    server.on('upgrade', watchClose);
    observed.add(server);
  }
});
// 只在本轮测试网关中替换两个月界时刻，或模拟指定事务的一次回执丢失。
// 保留 PostgreSQL 的真实行锁、快照、提交和回滚，不改变数据库或宿主时钟。
const marker = '/tmp/qa-admission';
writeFileSync(marker, 'reset');
const query = pg.Client.prototype.query;
const pending = new WeakMap();
pg.Client.prototype.query = function (text, ...args) {
  if (typeof text === 'string') {
    if (text === 'ROLLBACK' && pending.get(this) === 'committing') {
      // 断开的客户端无法撤回正在提交的事务。
      pending.delete(this);
      return Promise.resolve();
    }
    if (text === 'ROLLBACK' || text === 'BEGIN') pending.delete(this);
    if (text === 'COMMIT' && pending.has(this)) {
      const mode = pending.get(this);
      pending.delete(this);
      if (mode === 'delete-inflight') {
        // 先通知网关连接中断，保留原行锁和独占连接，稍后真实提交并归还连接。
        const release = this.release;
        const committed = query.call(this, 'select pg_sleep(0.5)').then(() => query.call(this, 'COMMIT'));
        this.release = () => committed.then(() => release(), release);
        pending.set(this, 'committing');
        return Promise.reject(new Error('QA connection lost during commit'));
      }
      const rollback = mode === 'rollback' || mode === 'delete-rollback' || mode === 'unsettled';
      return query.call(this, rollback ? 'ROLLBACK' : text).then(() => {
        throw new Error('QA missing acknowledgement');
      });
    }
    if (text.startsWith('select * from voice_designs where owner=') &&
        readFileSync(marker, 'utf8') === 'design-read') {
      writeFileSync(marker, 'reset');
      // Pool.query 通过回调接收错误，保留真实驱动的返回方式。
      return query.call(this, 'select 1/0', [], ...args.slice(1));
    }
    if (text.startsWith('update voice_designs set')) {
      const mode = readFileSync(marker, 'utf8');
      if (text.includes("status='deleted',remote_deletion=") && ['delete-commit','delete-inflight','delete-rollback'].includes(mode)) {
        writeFileSync(marker, 'reset');
        pending.set(this, mode);
      } else if (text.startsWith('update voice_designs set remote_deletion=$3') && mode === 'delete-settle') {
        writeFileSync(marker, 'reset');
        return query.call(this, 'select 1/0', [], ...args.slice(1));
      }
    }
    if (text.includes('clock_timestamp()') || text.startsWith('insert into calls')) {
      const mode = readFileSync(marker, 'utf8');
      if (mode === 'before' || mode === 'after') {
        const at = mode === 'before' ? '2031-01-31 15:59:59.999999+00' : '2031-01-31 16:00:00+00';
        text = text.replaceAll('clock_timestamp()', "timestamptz '" + at + "'");
      }
      if ((text.startsWith('insert into calls') && ['commit','rollback','failed'].includes(mode)) ||
          (mode === 'follower' && text.includes('diagnostic from calls')) ||
          (text.startsWith('update calls set ended') && ['settle', 'unsettled'].includes(mode))) {
        writeFileSync(marker, 'reset');
        if (mode === 'failed') return Promise.reject(new Error('QA write rejected'));
        pending.set(this, mode);
      }
    }
  }
  return query.call(this, text, ...args);
};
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
    await migrate('009');
    assert.deepEqual(await history(), saved);
    assert.deepEqual((await db.query('select * from projects')).rows,
      [{ ...project[0], monthly_call_limit: null, concurrent_call_limit: null }]);
    await migrate('010');
    assert.deepEqual((await db.query('select * from calls')).rows,
      [{ ...call, diagnostic: null, purpose: null, metrics: null }]);
    const old = await history();
    await migrate('011');
    assert.deepEqual(await history(), old);
    assert.equal((await db.query('select * from voice_designs')).rowCount, 0);
    console.log('QA migration 010 to 011 preserved history and started without voice designs');
    console.log('QA migration 009 to 010 preserved the original call without inferred measurements');
    console.log('QA migration 008 to 009 preserved history and left both project limits unset');
  }
} finally {
  await db.query('rollback');
  await db.end();
}
