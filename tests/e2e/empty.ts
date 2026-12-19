import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base = process.argv.includes('--qa') ? 'http://127.0.0.1:18787/' : 'http://127.0.0.1:8787/';
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
const page = await browser.newPage();
try {
  await page.goto(base);
  await page.waitForLoadState('networkidle');
  if ((await page.getByText('连接你的第一个模型').count()) === 0)
    throw new Error('Nonempty installation');
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: '.local/reports/empty-' + width + '.png' });
  }
  for (const name of ['文本', '语音合成', '实时语音']) {
    await page.getByRole('button', { name, exact: true }).click();
    assert(await page.getByRole('button', { name: '去设置', exact: true }).isVisible());
  }
  await page.getByRole('button', { name: '用量', exact: true }).click();
  await page.locator('.metrics').waitFor();
  await page.getByRole('button', { name: '模型价格', exact: true }).click();
  await page.getByText('先在设置中添加模型，再配置单价').waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: '图像', exact: true }).click();
  await page.getByText('前往设置').click();
  await page.getByRole('button', { name: '新增生图模型', exact: true }).click();
  assert(await page.getByRole('button', { name: '粘贴配置', exact: true }).isVisible());
  await page.getByTitle('关闭', { exact: true }).click();
  await page.getByText('新建连接').first().click();
  assert(await page.locator('dialog').isVisible());
  for (const path of ['health', 'openapi.json', 'client.ts', 'client.ps1', 'gateway.ts', 'capture.js'])
    assert((await page.request.get(base + path)).ok());
  console.log('PASS empty install, onboarding and docs');
} finally {
  await browser.close();
}
