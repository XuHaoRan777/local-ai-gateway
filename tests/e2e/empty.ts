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
  assert.deepEqual(await page.locator('.metrics strong').allTextContents(), ['—', '—', '—']);
  assert.equal(await page.getByRole('button', { name: /模型价格|项目预算/ }).count(), 0);
  await page.getByText('没有匹配的调用记录').waitFor();
  await page.getByRole('button', { name: '图像', exact: true }).click();
  await page.getByText('前往设置').click();
  await page.getByRole('button', { name: '新增生图模型', exact: true }).click();
  assert(await page.getByRole('button', { name: '粘贴配置', exact: true }).isVisible());
  await page.getByTitle('关闭', { exact: true }).click();
  await page.getByText('新建连接').first().click();
  const dialog = page.locator('dialog');
  await dialog.waitFor();
  assert.equal(await dialog.locator('input:visible, select:visible').count(), 3);
  for (const name of ['厂商名称', '基础地址', 'API Key'])
    assert(await dialog.getByLabel(name, { exact: true }).isVisible());
  assert.equal(await dialog.getByLabel('API Key').getAttribute('type'), 'password');
  await page.screenshot({ path: '.local/reports/connection-mobile.png' });
  await dialog.getByLabel('基础地址').fill('https://generativelanguage.googleapis.com/');
  await dialog.locator('summary').click();
  assert.equal(await dialog.getByLabel('厂商预设').inputValue(), 'Google Gemini');
  assert.equal(await dialog.getByLabel('认证方式').inputValue(), 'x-goog-api-key');
  await dialog.getByLabel('基础地址').fill('https://api.apiyi.com');
  assert.equal(await dialog.getByLabel('厂商预设').inputValue(), '自定义');
  assert.equal(await dialog.getByLabel('认证方式').inputValue(), 'bearer');
  assert.equal(await dialog.getByLabel('超时（秒）').inputValue(), '300');
  assert.equal(await dialog.getByLabel('并发上限').inputValue(), '2');
  assert(await dialog.getByLabel('启用').isChecked());
  assert(await dialog.getByLabel('设为默认').isChecked());
  await dialog.getByLabel('认证方式').selectOption('custom');
  await dialog.getByLabel('基础地址').fill('https://api.anthropic.com');
  assert.equal(await dialog.getByLabel('认证方式').inputValue(), 'custom');
  assert(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth));
  for (const path of ['health', 'openapi.json', 'client.ts', 'client.ps1', 'gateway.ts', 'capture.js'])
    assert((await page.request.get(base + path)).ok());
  console.log('PASS empty install, onboarding and docs');
} finally {
  await browser.close();
}
