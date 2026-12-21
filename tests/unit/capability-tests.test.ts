import assert from 'node:assert/strict';
import test from 'node:test';
import { callMonths } from '../../apps/web/src/features/settings/capability-tests/run.ts';
import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { AccessGuard } from '../../apps/api/src/common/access.guard.ts';
import { Batch, lifetime } from '../../apps/api/src/modules/capability-tests/batch.ts';
import { generation, latest, expireTests } from '../../apps/api/src/modules/models/test-history.ts';
import { LiveTest } from '../../apps/api/src/modules/capability-tests/live-test.ts';
import { diagnostic } from '../../apps/api/src/common/diagnostic.ts';
import { decodeProduct } from '../../apps/api/src/modules/capability-tests/audio.ts';
import type { Choice } from '../../apps/api/src/modules/capability-tests/catalog.ts';

test('本机服务未启用时，预览、创建、执行、查询与停止都不得进入控制器', () => {
  const old = process.env.LOCAL_STUDIO;
  try {
    delete process.env.LOCAL_STUDIO;
    for (const [method, suffix] of [
      ['GET', ''],
      ['POST', ''],
      ['GET', '/id'],
      ['DELETE', '/id'],
      ['POST', '/id/items/0'],
    ]) {
      const req = {
        method,
        routeOptions: { url: '/studio/capability-tests' + suffix },
        headers: { 'x-studio': '1', 'sec-fetch-site': 'same-origin' },
      };
      const context = { switchToHttp: () => ({ getRequest: () => req }) } as ExecutionContext;
      assert.throws(() => new AccessGuard().canActivate(context), {
        status: 403,
        code: 'FORBIDDEN',
      });
    }
  } finally {
    if (old === undefined) delete process.env.LOCAL_STUDIO;
    else process.env.LOCAL_STUDIO = old;
  }
});
test('跨上海自然月时优先查开始月份，再查结束月份的调用日志', () => {
  assert.deepEqual(callMonths('2027-01-01T00:00:01+08:00', 2000), ['2026-12', '2027-01']);
  assert.deepEqual(callMonths('2026-12-01T00:00:10+08:00', 1000), ['2026-12']);
});

function target(): Choice {
  const group = {
    alias: randomUUID(),
    caseId: 'realtime',
    purpose: 'realtime',
    selection: 'model',
  } as const;
  return { ...group, targetRef: randomUUID(), version: generation(group), conditions: 'manual' };
}
function issue(t: Choice) {
  const b = new Batch([t, t], 2);
  const a = b.start(0, t.targetRef, randomUUID());
  a.ticket();
  return { b, a, live: new LiveTest(a) };
}
test('预留票不过项，过期、改配、停止和批次到期后原票无效', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const choice = target();
  const first = issue(choice);
  assert.equal(first.b.view.reservedCalls, 1);
  assert.equal(first.a.summary.calls, 0);
  assert.throws(() => first.b.start(1, choice.targetRef, randomUUID()), { status: 409 });
  t.mock.timers.tick(30001);
  assert(!first.live.valid());
  assert.equal(first.a.summary.code, 'TICKET_EXPIRED');
  assert.throws(first.a.admitting);
  const second = issue(choice);
  second.b.stop();
  assert(!second.live.valid());
  const third = issue(choice);
  t.mock.timers.setTime(Date.now() + lifetime);
  assert(!third.live.valid());
  assert.throws(third.a.admitting);
  const fourth = issue(choice);
  expireTests(choice.alias);
  assert(!fourth.live.valid());
});
test('有效回复只可来自确认轮次，异常断开及未完成不算通过', () => {
  for (const code of ['DISCONNECTED', 'CANCELLED', 'TIMEOUT', undefined]) {
    const item = issue(target());
    item.a.admitting();
    item.a.commit();
    item.a.count('calls');
    item.live.start();
    assert.throws(item.live.start);
    item.live.observe({ type: 'done' });
    item.live.settle(code, diagnostic('upstream', 'possible'), true);
    assert.notEqual(item.a.summary.status, 'passed');
    assert.equal(item.b.view.items[1].status, 'skipped');
  }
});
test('实时空闲、会话超限和本机拥塞不覆盖通过，等待上游回复超时记失败', () => {
  const choice = target();
  const connect = () => {
    const item = issue(choice);
    item.a.admitting();
    item.a.commit();
    item.a.count('calls');
    return item;
  };
  const prior = connect();
  prior.live.start();
  prior.live.play(6400);
  prior.live.observe({ type: 'done' });
  prior.live.settle(undefined, diagnostic('gateway', 'possible'), true);
  assert.equal(prior.a.summary.status, 'passed');
  for (const code of ['TIMEOUT', 'SESSION_LIMIT', 'CONGESTION']) {
    const idle = connect();
    idle.live.settle(code, diagnostic('gateway', 'possible'), false);
    assert.equal(idle.a.summary.status, code === 'CONGESTION' ? 'unknown' : 'incomplete');
    assert.equal(idle.b.view.items[1].status, 'skipped');
    assert.deepEqual(latest(choice, 'manual'), prior.a.summary);
  }
  const waiting = connect();
  waiting.live.start();
  waiting.live.settle('TIMEOUT', diagnostic('upstream', 'possible'), false);
  assert.equal(latest(choice, 'manual').status, 'failed');
});
test('自动断句要有实际断句事件，手动结束收音不足以判定通过', () => {
  const item = issue({ ...target(), caseId: 'realtime_auto' });
  item.a.admitting();
  item.a.commit();
  item.a.count('calls');
  item.live.start();
  item.live.play(6400);
  item.live.observe({ type: 'done' });
  item.live.settle(undefined, diagnostic('gateway', 'possible'), true);
  assert.equal(item.a.summary.status, 'incomplete');
});
test('按受理顺序保留最近结论，取消、默认切换与重建不串组', () => {
  const choice = target();
  const next = () => {
    const { a } = issue(choice);
    a.admitting();
    a.commit();
    a.count('calls');
    return a;
  };
  const late = next(),
    passed = next();
  passed.finish('passed');
  late.finish('failed', 'LATE');
  const read = () => latest(choice, 'manual');
  assert.deepEqual(read(), passed.summary);
  next().finish('incomplete');
  next().finish('unknown');
  const cancelled = next();
  cancelled.cancel();
  cancelled.finish('failed');
  expireTests(choice.alias, 'primary');
  assert.deepEqual(read(), passed.summary);
  const obsolete = next();
  expireTests(choice.alias);
  obsolete.finish('passed');
  assert.equal(read().status, 'stale');
  expireTests(choice.alias, undefined, undefined, true);
  assert.equal(read().status, 'unverified');
});
test('MP3 整段检查实际输出 PCM 样本，伪造音频不能通过', async () => {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x64]);
  assert((await decodeProduct(Buffer.concat(Array(40).fill(frame)), 44100, 'mp3')) > 0);
  await assert.rejects(decodeProduct(Buffer.alloc(30), 44100, 'mp3'), { code: 'FORMAT' });
});
