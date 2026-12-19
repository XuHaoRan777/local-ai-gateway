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
const { id } = await post('connections', {
  ...enabled,
  name: '百炼 ' + uid,
  base: 'http://mock:9090',
  auth: 'bearer',
  timeout: 10,
  parallel: 2,
  key: randomUUID(),
  vendor: '阿里百炼',
});
await post('models', {
  ...enabled,
  alias,
  connection: id,
  upstream: 'fixture',
  name: '编辑助手',
  protocol: 'Chat Completions',
  template: preset('Chat Completions'),
  vision: false,
  system: '',
});
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(5000);
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
const label = (name: string) => page.getByLabel(name, { exact: true }).first();
const shot = (name: string) => page.screenshot({ path: '.local/reports/billing-' + name + '.png' });
async function save(btn = '保存') {
  const done = page.waitForResponse((r) => r.url().includes('studio/billing?'));
  await click(btn);
  assert((await done).ok());
  await page.locator('dialog').waitFor({ state: 'hidden' });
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
  await click('模型价格');
  await page.getByPlaceholder('搜索模型、厂商或未定价').fill(alias);
  await click('设置价格');
  await label('输入价格（元 / 百万 Token）').fill('2.5');
  await label('输出价格（元 / 百万 Token）').fill('8');
  await label('单次 Token 上限（输入与输出合计）').fill('32000');
  await shot('price');
  await save();
  await page.getByText('每百万 Token · 输入 / 输出', { exact: false }).first().waitFor();
  await click('项目预算');
  await page.getByPlaceholder('搜索项目名称或 ID').fill(project);
  await click('设置上限');
  await label('每月上限（元）').fill('5.50');
  await save();
  await post(
    'chat/completions',
    { model: alias, messages: [{ role: 'user', content: 'synthetic' }] },
    secret,
  );
  await click('刷新用量');
  await page.getByText('¥0.00041', { exact: true }).first().waitFor();
  await shot('budget');
  await click('调用日志');
  await label('筛选模型').selectOption(alias);
  await page.locator('.feeTable tbody tr').filter({ hasText: project }).waitFor();
  await click('详情');
  await shot('detail');
  await label('核实后金额（元）').fill('0.00045');
  await save('确认核账');
  await page.getByText('已核账', { exact: true }).waitFor();
  await click('费用概览');
  await page.locator('.metrics').getByText('¥0.00045').waitFor();
  await click('设置');
  await click('模型');
  await page
    .locator('article')
    .filter({ hasText: alias })
    .getByRole('button', { name: '价格', exact: true })
    .click();
  assert.equal(await label('输入价格（元 / 百万 Token）').inputValue(), '2.5');
  await click('取消');
  await click('项目接入');
  await page
    .locator('article')
    .filter({ hasText: project })
    .getByRole('button', { name: '预算', exact: true })
    .click();
  assert.equal(await label('每月上限（元）').inputValue(), '5.5');
  await click('取消');
  assert.deepEqual(errors, []);
  console.log('PASS Chrome billing from model rates to corrected cost, 320-1440px');
} finally {
  await browser.close();
}
