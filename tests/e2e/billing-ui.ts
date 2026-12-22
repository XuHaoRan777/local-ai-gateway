import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { preset } from '../../packages/contracts/index.ts';
import { checkView, widths } from './visual.ts';
import { navigate } from './navigation.ts';
const base = 'http://127.0.0.1:18787/';
const uid = randomUUID().slice(0, 7);
async function post(path: string, body: unknown, space: 'studio' | 'v1' = 'studio') {
  const response = await fetch(base + space + '/' + path, {
    method: 'POST',
    headers: {
      ...(space === 'studio' ? { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1' } : {}),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  assert(response.ok);
  return (await response.json()) as any;
}
const alias = 'editor-' + uid;
const enabled = { enabled: true, primary: false };
const connection = {
  ...enabled,
  name: '百炼 ' + uid,
  base: 'http://mock:9090',
  auth: 'bearer',
  timeout: 10,
  parallel: 2,
  key: randomUUID(),
  vendor: '阿里百炼',
};
await post('models', {
  connection,
  model: {
    ...enabled,
    primary: true,
    alias,
    upstream: 'fixture',
    name: '编辑助手',
    protocol: 'Chat Completions',
    template: preset('Chat Completions'),
    vision: false,
    system: '',
  },
});
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(5000);
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
const label = (name: string) => page.getByLabel(name, { exact: true }).first();
const shot = (name: string) => page.screenshot({ path: '.local/reports/billing-' + name + '.png' });
for (const content of ['synthetic', 'no-usage']) {
  await post('chat/completions', { messages: [{ role: 'user', content }] }, 'v1');
}
try {
  await page.goto(base);
  await click('用量');
  await page.locator('.metrics').waitFor();
  await checkView(page, '全局用量', '.billing', '.feeFilters button');
  await shot('overview');
  assert.equal(await page.getByRole('button', { name: '按项目' }).count(), 0);
  assert.equal(await page.getByLabel('筛选项目').count(), 0);
  assert.equal(await page.locator('option[value="project"], option[value="blocked"]').count(), 0);
  await click('按用途');
  await page.getByRole('columnheader', { name: '用途' }).waitFor();
  await label('筛选用途').selectOption('chat');
  await page.locator('.feeTable').getByText('普通文本', { exact: true }).waitFor();
  await click('统计');
  await page.getByRole('dialog').getByText('平均耗时').waitFor();
  await shot('group');
  await page.keyboard.press('Escape');
  await click('重置');
  await page.getByRole('columnheader', { name: '厂商' }).waitFor();
  await click('按模型');
  await page.getByRole('columnheader', { name: '模型' }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('phone');
  for (const width of [320, 390, 560, 768, ...widths(740, 850, 1060), 940, 1051, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(
        () =>
          document.querySelector('main.billing')!.scrollWidth <= innerWidth &&
          Array.from(document.querySelectorAll('nav button')).every(
            (b) => b.getBoundingClientRect().right <= innerWidth,
          ),
      ),
      'overflow ' + width,
    );
  }
  const month = await label('用量月份').inputValue();
  let arrived!: () => void, release!: () => void;
  const ready = new Promise<void>((resolve) => { arrived = resolve; });
  const wait = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/studio/billing?**', async (route) => {
    const response = await route.fetch({ headers: { ...route.request().headers(), 'sec-fetch-site': 'same-origin' } });
    assert.equal(response.status(), 200);
    arrived();
    await wait;
    await route.fulfill({ response });
  }, { times: 1 });
  await label('用量月份').fill('2002-03');
  await ready;
  assert.equal(await page.locator('.metrics,.feeTable').count(), 0);
  await label('用量月份').fill('2000-01');
  await page.getByText('没有匹配的调用记录').waitFor();
  const arrivedLate = page.waitForResponse((r) => r.url().includes('month=2002-03'));
  release();
  await (await arrivedLate).finished();
  await page.getByText('没有匹配的调用记录').waitFor();
  assert.equal(await page.locator('.feeTable').count(), 0);
  await label('用量月份').fill(month);
  await page.locator('.feeTable').waitFor();
  await label('筛选厂商').selectOption('阿里百炼');
  await label('筛选状态').selectOption('succeeded');
  await label('筛选模型').selectOption(alias);
  await page.getByText('2 次调用，1 次有总量。', { exact: false }).waitFor();
  assert.deepEqual(await page.locator('.metrics strong').allTextContents(), ['120', '100', '20']);
  const row = page.locator('.feeTable tbody tr').filter({ hasText: alias });
  await row.waitFor();
  assert.equal(await row.locator('.barCell b').textContent(), '120');
  assert(!/价格|预算|核账|人民币|¥/.test(await page.locator('main.billing').innerText()));
  await page.getByText(/实际费用不可核实/).waitFor();
  await row.getByRole('button', { name: '明细' }).click();
  const logs = page.locator('.feeTable tbody tr').filter({ hasText: alias });
  await page.getByText('输入 100 · 输出 20').waitFor();
  await page.getByText('输入 — · 输出 —').waitFor();
  assert.equal(await logs.count(), 2);
  await logs.filter({ hasText: '输入 100' }).getByRole('button', { name: '详情' }).click();
  const modal = page.locator('dialog');
  await modal.getByText('总 Token').waitFor();
  assert.equal(await modal.locator('input').count(), 0);
  assert(!/价格|预算|核账|人民币|¥/.test(await modal.innerText()));
  const id = await modal
    .locator('dt')
    .filter({ hasText: '调用 ID' })
    .locator('xpath=following-sibling::dd[1]')
    .innerText();
  for (const label of ['首个文本','排队','推理与建连','实际费用','普通文本'])
    assert((await modal.innerText()).includes(label), label);
  assert(!/项目|共享|空间/.test(await modal.innerText()));
  await shot('detail');
  await page.getByTitle('关闭', { exact: true }).click();
  await label('日志 ID').fill(id);
  await page.getByTitle('查找 ID').click();
  await page.getByText('1 次调用 · 120 Token').waitFor();
  assert.equal(await logs.count(), 1);
  await shot('logs');
  await page.getByRole('button', { name: /^ID/ }).click();
  await page.getByText('2 次调用 · 120 Token').waitFor();
  await click('用量概览');
  assert.equal(await label('筛选模型').inputValue(), alias);
  assert.equal(await label('筛选厂商').inputValue(), '阿里百炼');
  assert.equal(await label('筛选状态').inputValue(), 'succeeded');
  await click('重置');
  await click('调用日志');
  await label('筛选用途').selectOption('realtime');
  await click('详情');
  await modal.getByText('已传输出音频', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await click('重置');
  const next = page.getByTitle('下一页');
  await page.locator('.feeTable tr').nth(25).waitFor();
  await next.click();
  await page.getByTitle('上一页').click();
  await page.locator('.feeTable tr').nth(25).waitFor();
  const failed = await fetch(base + 'v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'verify-reject' }] }),
  });
  assert.equal(failed.status, 502);
  const requestId = failed.headers.get('x-request-id')!;
  assert.equal((await failed.json()).requestId, requestId);
  assert.equal(failed.headers.get('x-upstream-state'), 'rejected');
  await label('日志 ID').fill(requestId);
  await page.getByTitle('查找 ID').click();
  await page.getByText('1 次调用 · — Token').waitFor();
  await click('详情');
  const detail = await modal.innerText();
  for (const text of ['厂商调用', '明确拒绝', '直接重试', '否', '重复计费风险', '请先核对厂商记录和账单', requestId])
    assert(detail.includes(text), text);
  assert(!/upstream-private|verify-reject/.test(detail));
  await shot('diagnostic');
  await page.getByTitle('关闭', { exact: true }).click();
  await navigate(page, '文本', '设置');
  await page.getByRole('row').filter({ hasText: alias }).first().waitFor();
  assert.equal(await page.getByRole('button', { name: '价格', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: /预算|项目接入|签发令牌/ }).count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS Chrome Token overview, grouped totals, logs, settings and 320-1440px');
} finally {
  await browser.close();
}
