import { chromium } from 'playwright-core';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { navigate } from './navigation.ts';
await mkdir('.local/reports', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
page.setDefaultTimeout(6500);
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const button = (name: string) => page.getByRole('button', { name, exact: true }).first();
const click = async (name: string) => button(name).click();
const title = async (name: string) => page.getByTitle(name, { exact: true }).first().click();
const shot = async (name: string) => {
  await page.screenshot({ path: '.local/reports/' + name + '.png' });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
};
const field = (s: string) => page.getByLabel(s, { exact: true }).first();
const suffix = randomUUID().slice(0, 6);
const alias = 'studio-' + suffix;
try {
  await page.goto('http://127.0.0.1:18787/');
  for (const helper of [false, true]) {
    await navigate(page, helper ? '文本' : '图像', '设置');
    await click(helper ? '新增文本模型' : '新增图像模型');
    await field('配置名称').fill((helper ? '文字助手 ' : '山野 ') + suffix);
    await field(helper ? '上游模型 ID' : '模型快照').fill('fixture');
    await field('API Key').fill(randomUUID());
    await field('设为默认').check();
    await page.locator('dialog summary').click();
    await field('稳定别名').fill(helper ? 'helper-' + suffix : alias);
    if (!helper) await click('HTTP 模板');
    await field('请求地址').fill(
      'http://mock:9090/v1/' + (helper ? 'chat/completions' : 'images/generations'),
    );
    await click('校验并预览');
    await page.getByText(/本地校验通过/).waitFor();
    await click('保存');
    await page.locator('dialog').waitFor({ state: 'hidden' });
  }
  await navigate(page, '图像', '工作台');
  await field('生图模型').selectOption(alias);
  await field('提示词').fill('山雾 ' + suffix);
  await click('优化提示词');
  await click('获取建议');
  await click('采用建议');
  assert((await field('提示词').inputValue()).includes('清晨'));
  await click('撤销');
  assert.equal(await field('提示词').inputValue(), '山雾 ' + suffix);
  await field('数量').selectOption('2');
  await field('提示词').press('Control+Enter');
  await page
    .locator('.film button[title*="山雾 ' + suffix + '"]')
    .locator('img')
    .waitFor();
  await page.locator('.switch').waitFor();
  await title('下一张');
  await title('放大');
  await title('适应窗口');
  await shot('desktop');
  const dl = page.waitForEvent('download');
  await title('下载原图');
  assert(!(await (await dl).failure()));
  await title('用作参考图');
  await title('参考图 1');
  await page.locator('dialog img').waitFor();
  await title('关闭');
  await field('提示词').fill('第二次 ' + suffix);
  await field('数量').selectOption('1');
  await field('生图模型').selectOption({ index: 0 });
  await field('生图模型').selectOption(alias);
  assert.equal(await page.locator('.entry img').count(), 1);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('.generate:enabled').waitFor();
  await click('生成');
  await page
    .locator('.film button[title*="第二次 ' + suffix + '"]')
    .locator('img')
    .waitFor();
  await page.locator('.film button').nth(1).click();
  await page.locator('.switch').waitFor();
  await shot('compact');
  await page.reload();
  await page.locator('.switch').waitFor();
  assert.equal(await field('提示词').inputValue(), '第二次 ' + suffix);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('phone');
  await title('任务记录');
  await page.locator('dialog select').selectOption('needs_review');
  await page.locator('dialog .record').first().waitFor();
  await title('关闭');
  await navigate(page, '图像', '历史');
  await page.getByRole('heading', { name: '图像历史' }).waitFor();
  await shot('gallery-phone');
  await navigate(page, '图像', '工作台');
  await title('任务记录');
  assert.equal(await page.locator('dialog select').inputValue(), 'needs_review');
  await title('关闭');
  assert.equal(await field('提示词').inputValue(), '第二次 ' + suffix);
  await page.locator('.mobile').click();
  await shot('drawer');
  await click('完成');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'mobile.png',
      mimeType: 'image/png',
      buffer: Buffer.from(await (await fetch('http://127.0.0.1:19090/image')).arrayBuffer()),
    });
  await title('参考图 2');
  await click('前移');
  await title('关闭');
  await field('提示词').fill('手机 ' + suffix);
  await click('生成');
  await page
    .locator('.film button[title*="手机 ' + suffix + '"]')
    .locator('img')
    .waitFor();
  const mobile = page.waitForEvent('download');
  await title('下载原图');
  assert(!(await (await mobile).failure()));
  await navigate(page, '图像', '历史');
  await page.getByPlaceholder('搜索提示词').fill('第二次 ' + suffix);
  await page.locator('.cards button').first().click();
  await title('作品详情');
  await click('复用参数');
  await title('作品详情');
  await click('删除作品');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await navigate(page, '文本', '设置');
  await click('新增文本模型');
  await shot('mobile-form');
  await title('关闭');
  assert.deepEqual(errors, []);
  console.log(
    'PASS Chrome desktop, compact, mobile, configuration, assistant, generation, gallery and delete',
  );
} catch (e) {
  console.error(errors, await page.locator('dialog strong').allInnerTexts());
  throw e;
} finally {
  await browser.close();
}
