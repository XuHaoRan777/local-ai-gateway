import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import pg from 'pg';
import { acquireExecutorLock } from '../../apps/api/src/database/db.ts';

for (const stall of ['set idle_session_timeout', 'select pg_try_advisory_lock', 'select 1']) {
  test(`executor exits on a silent connection during ${stall}`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const client = new pg.Client();
    const exit = t.mock.method(process, 'exit', () => {});
    t.mock.method(console, 'error', () => {});
    const queries: string[] = [];
    t.mock.method(client, 'query', async (sql: string) => {
      queries.push(sql);
      if (sql.startsWith(stall)) return new Promise(() => {});
      return { rows: [{ ok: true }] };
    });
    void acquireExecutorLock(client);
    await turn();
    if (stall === 'select 1') t.mock.timers.tick(20_000);
    assert.match(queries[0], /^set idle_session_timeout/);
    assert.ok(queries.at(-1)?.startsWith(stall));
    t.mock.timers.tick(9999);
    assert.equal(exit.mock.callCount(), 0);
    t.mock.timers.tick(1);
    assert.deepEqual(exit.mock.calls.map((call) => call.arguments), [[1]]);
  });
}
