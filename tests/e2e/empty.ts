import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { imageStudio } from './image-studio.ts';
import { navigate } from './navigation.ts';
const base = process.argv.includes('--qa') ? 'http://127.0.0.1:18787/' : 'http://127.0.0.1:8787/';
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
const page = await browser.newPage();
try {
  await page.goto(base);
  await page.waitForLoadState('networkidle');
  const brand = 'Local AI Gateway';
  assert.equal(await page.title(), brand);
  assert.equal((await (await page.request.get(base + 'openapi.json')).json()).info.title, brand);
  const matchesBrand = await page.locator('link[rel="icon"]').evaluate(async (link: HTMLLinkElement) => {
    const image = new Image(32, 32);
    image.src = link.href;
    await image.decode();
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.drawImage(image, 0, 0, 32, 32);
    const pixels = new Uint32Array(ctx.getImageData(0, 0, 32, 32).data.buffer);
    ctx.fillStyle = getComputedStyle(document.querySelector('.brand > svg')!).color;
    ctx.fillRect(0, 0, 1, 1);
    return pixels.includes(new Uint32Array(ctx.getImageData(0, 0, 1, 1).data.buffer)[0]);
  });
  assert(matchesBrand, '浏览器图标应使用侧栏光圈的品牌色');
  if ((await page.getByText('画布待命').count()) === 0) throw new Error('Nonempty installation');
  const sidebar = page.getByRole('navigation', { name: '主导航' });
  assert.equal(await page.getByText(brand).count(), 0);
  assert.equal(await page.getByText('本地服务').count(), 0);
  assert.deepEqual(await sidebar.locator('.navHeading').allTextContents(), [
    '工作台',
    '历史',
    '用量',
    '设置',
  ]);
  for (const name of ['历史', '设置', '工作台']) {
    const heading = sidebar.getByRole('button', { name, exact: true });
    await heading.press('Enter');
    assert.equal(await heading.getAttribute('aria-current'), 'page');
    const menu = page.getByRole('navigation', { name: name + '类别' });
    assert.deepEqual(await menu.getByRole('button').allTextContents(), [
      '图像',
      '文本',
      '语音合成',
      '实时语音',
      '语音识别',
    ]);
    assert.equal(await menu.locator('[aria-current=page]').innerText(), '图像');
  }
  const text = page.getByRole('navigation', { name: '工作台类别' }).getByText('文本');
  await text.press('Space');
  await sidebar.getByText('历史').press('Enter');
  assert.equal(await page.locator('.navBar [aria-current]').innerText(), '文本');
  await sidebar.getByText('用量').press('Enter');
  assert.equal(await page.locator('.navBar nav').count(), 0);
  await sidebar.getByText('设置').press('Enter');
  assert.equal(await page.locator('.navBar [aria-current]').innerText(), '文本');
  await navigate(page, '图像', '工作台');
  assert.equal(await page.getByRole('button', { name: '任务记录' }).count(), 0);
  await page.locator('.previewFrame').click();
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [1061, 720],
  ]) {
    await page.setViewportSize({ width, height });
    const side = (await sidebar.boundingBox())!;
    assert(await sidebar.evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth));
    const main = (await page.locator('.workspace').boundingBox())!;
    assert(
      side.x + side.width <= main.x && side.height === height && main.y === 66 && side.width === 82,
    );
    const left = (await page.locator('.imageForm').boundingBox())!;
    const right = (await page.locator('.previewFrame').boundingBox())!;
    assert(left.x + left.width < right.x && right.height > 400);
    assert(
      await page
        .locator('.imageForm')
        .evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth),
    );
    await page.screenshot({ path: '.local/reports/empty-' + width + '.png' });
  }
  await page.setViewportSize({ width: 980, height: 720 });
  const open = page.getByRole('button', { name: '打开导航' });
  await open.click();
  await sidebar.waitFor();
  assert.equal(await page.getByText(brand).count(), 0);
  assert(await sidebar.locator('.brand > svg').isVisible());
  assert(await sidebar.evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert.equal(await sidebar.locator('[aria-current=page]').innerText(), '工作台');
  await page.screenshot({ path: '.local/reports/navigation-window.png' });
  await page.keyboard.press('Escape');
  await sidebar.waitFor({ state: 'hidden' });
  assert(await open.evaluate((el) => document.activeElement === el));
  await page.route(
    '**/studio/billing?**',
    (route) => route.fulfill({ status: 503, json: { message: '暂时无法读取' } }),
    { times: 1 },
  );
  for (const name of ['文本', '语音合成', '实时语音','语音识别']) {
    await navigate(page, name, '历史');
    if (name === '文本') {
      await page.getByRole('alert').getByText('重试').click();
    }
    await page.getByText('所选月份暂无' + name + '记录').waitFor();
    await page.getByRole('button', { name: '前往工作台' }).click();
    await page.getByRole('button', { name: '去设置', exact: true }).click();
    await page.getByRole('heading', { name: name + '模型', exact: true }).waitFor();
    if (name === '语音识别') await page.getByText(/尚未配置语音识别/).waitFor();
    assert.equal(
      await page.getByRole('button', { name: /项目接入|签发令牌|文本与语音|^全部$/ }).count(),
      0,
    );
  }
  await navigate(page, '用量');
  await page.locator('.metrics').waitFor();
  assert.deepEqual(await page.locator('.metrics strong').allTextContents(), ['—', '—', '—']);
  assert.equal(await page.getByRole('button', { name: /模型价格|项目预算/ }).count(), 0);
  await page.getByText('没有匹配的调用记录').waitFor();
  await navigate(page, '图像', '工作台');
  await page.getByText('前往设置').click();
  await page.getByRole('button', { name: '新增图像模型', exact: true }).click();
  assert(await page.getByRole('button', { name: '粘贴配置', exact: true }).isVisible());
  await page.getByRole('button', { name: 'AI 配置' }).click();
  await page.getByText(/需要先添加并启用一个文本模型/).waitFor();
  assert(await page.getByRole('button', { name: '从粘贴内容生成' }).isDisabled());
  assert.equal(await page.getByRole('button', { name: '从网址生成' }).count(), 0);
  await page.getByTitle('关闭', { exact: true }).click();
  assert.equal(await page.getByRole('button', { name: /^(连接|新建连接)$/ }).count(), 0);
  await navigate(page, '语音合成', '设置');
  await page.getByRole('button', { name: '新增语音合成模型' }).click();
  const dialog = page.locator('dialog');
  await dialog.waitFor();
  for (const name of ['配置名称', '上游模型 ID', '请求地址', 'API Key', '协议预设'])
    assert(await dialog.getByLabel(name, { exact: true }).isVisible());
  assert.equal(await dialog.getByLabel('API Key').getAttribute('type'), 'password');
  await page.screenshot({ path: '.local/reports/model-dialog.png' });
  const protocols = await dialog.getByLabel('协议预设').locator('option').allTextContents();
  assert(!protocols.some((p) => /Chat Completions|Realtime/.test(p)));
  await dialog.getByLabel('协议预设').selectOption('Gemini TTS');
  assert.match(
    await dialog.getByLabel('请求地址').inputValue(),
    /^https:\/\/generativelanguage\.googleapis\.com\//,
  );
  await dialog.locator('summary').click();
  assert.equal(await dialog.getByLabel('认证方式').count(), 0);
  assert.equal(await dialog.getByLabel('超时（秒）').inputValue(), '300');
  assert.equal(await dialog.getByLabel('并发上限').inputValue(), '2');
  assert(await dialog.getByLabel('启用配置').isChecked());
  assert(await dialog.getByLabel('设为默认').isChecked());
  assert(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth));
  for (const path of ['health', 'capture.js'])
    assert((await page.request.get(base + path)).ok());
  for (const path of ['gateway.ts', 'client.ts', 'client.ps1'])
    assert.equal((await page.request.get(base + path)).status(), 404, path);
  if (process.argv.includes('--qa')) await imageStudio(browser);
  console.log('PASS empty install, onboarding, public contract and removed downloads');
} finally {
  await browser.close();
}
