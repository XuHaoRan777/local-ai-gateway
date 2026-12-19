import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
const page = await browser.newPage();
try {
  await page.goto('http://127.0.0.1:8787/');
  await page.waitForLoadState('networkidle');
  if ((await page.getByText('连接你的第一个模型').count()) === 0)
    throw new Error('Nonempty installation');
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: 'reports/empty-' + width + '.png' });
  }
  await page.getByText('前往设置').click();
  await page.getByText('新建连接').first().click();
  assert(await page.locator('dialog').isVisible());
  for (const path of ['health', 'openapi.json', 'client.ts', 'client.ps1'])
    assert((await page.request.get('http://127.0.0.1:8787/' + path)).ok());
  console.log('PASS empty install, onboarding and docs');
} finally {
  await browser.close();
}
