import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { preset } from '../../packages/contracts/index.ts';
const base = 'http://127.0.0.1:18787/';
const uid = randomUUID().slice(0, 7);
async function post(path: string, body: unknown, secret?: string) {
  const response = await fetch(base + (secret ? 'v1/' : 'studio/') + path, {
    method: 'POST',
    headers: {
      ...(secret
        ? { Authorization: 'Bearer ' + secret }
        : { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1' }),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  assert(response.ok);
  return (await response.json()) as any;
}
const project = '工作室 ' + uid,
  alias = 'editor-' + uid;
const { secret } = await post('tokens', { name: project, scopes: ['text'] });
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
  await post('chat/completions', { model: alias, messages: [{ role: 'user', content }] }, secret);
}
try {
  await page.goto(base);
  await click('用量');
  await page.locator('.metrics').waitFor();
  await shot('overview');
  await click('按项目');
  await page.getByRole('columnheader', { name: '项目' }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('phone');
  for (const width of [320, 390, 560, 768, 851, 940, 1051, 1280, 1440]) {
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
  await label('筛选模型').selectOption(alias);
  await page.getByText('2 次调用，1 次有总量。', { exact: false }).waitFor();
  assert.deepEqual(await page.locator('.metrics strong').allTextContents(), ['120', '100', '20']);
  const row = page.locator('.feeTable tbody tr').filter({ hasText: project });
  await row.waitFor();
  assert.equal(await row.locator('.barCell b').textContent(), '120');
  assert(!/价格|费用|预算|核账|人民币|¥/.test(await page.locator('main.billing').innerText()));
  await row.getByRole('button', { name: '明细' }).click();
  const logs = page.locator('.feeTable tbody tr').filter({ hasText: project });
  await page.getByText('输入 100 · 输出 20').waitFor();
  await page.getByText('输入 — · 输出 —').waitFor();
  assert.equal(await logs.count(), 2);
  await logs.filter({ hasText: '输入 100' }).getByRole('button', { name: '详情' }).click();
  const modal = page.locator('dialog');
  await modal.getByText('总 Token').waitFor();
  assert.equal(await modal.locator('input').count(), 0);
  assert(!/价格|费用|预算|核账|人民币|¥/.test(await modal.innerText()));
  await shot('detail');
  await page.getByTitle('关闭', { exact: true }).click();
  await click('用量概览');
  assert.equal(await label('筛选模型').inputValue(), alias);
  await click('重置');
  await click('设置');
  await click('模型');
  await page.locator('article').filter({ hasText: alias }).first().waitFor();
  assert.equal(await page.getByRole('button', { name: '价格', exact: true }).count(), 0);
  await click('项目接入');
  await page.locator('article').filter({ hasText: project }).first().waitFor();
  assert.equal(await page.getByRole('button', { name: '预算', exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS Chrome Token overview, grouped totals, logs, settings and 320-1440px');
} finally {
  await browser.close();
}
