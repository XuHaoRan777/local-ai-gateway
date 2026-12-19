import { chromium } from 'playwright-core';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { previousImageConfig } from '../fixtures/image-config.ts';
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--no-proxy-server',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--mute-audio',
  ],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const errors: string[] = [];
page.setDefaultTimeout(7000);
page.on('pageerror', (e) => errors.push(e.message));
page.on('response', (r) => {
  if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname);
});
page.on('console', (e) => {
  if (e.type() === 'error')
    errors.push((e.location().url || '').split('?')[0].slice(0, 76) + ' ' + e.text().slice(0, 300));
});
page.on('dialog', (d) => d.accept());
const btn = (name: string) => page.getByRole('button', { name, exact: true }).first();
const click = (name: string) => btn(name).click();
const label = (s: string) => page.getByLabel(s, { exact: true }).first();
const shot = async (name: string) => {
  await page.screenshot({ path: '.local/reports/' + name + '.png' });
  assert(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        Array.from(document.querySelectorAll('nav button')).every(
          (b) => b.getBoundingClientRect().right <= innerWidth,
        ),
    ),
  );
};
const uid = randomUUID().slice(0, 7);
const conn = '百炼 ' + uid;
try {
  await page.goto('http://127.0.0.1:18787/');
  await click('设置');
  await click('新增生图模型');
  const imageName = '旧配置 ' + uid;
  await click('粘贴配置');
  await label('旧版 HTTP 配置').fill(JSON.stringify(previousImageConfig));
  await click('载入配置');
  assert.equal(await label('上游模型 ID').inputValue(), 'gpt-image-2.5-flare');
  assert.equal(await label('请求地址').inputValue(), previousImageConfig.request.url);
  await label('请求地址').fill('http://mock:9090/v1/images/generations');
  await label('配置名称').fill(imageName);
  await label('稳定别名').fill('legacy-' + uid);
  await shot('image-setup');
  await click('HTTP 模板');
  assert.equal(await label('请求头值 1').inputValue(), 'Bearer {{apiKey}}');
  await page.locator('dialog summary').filter({ hasText: '请求体参数' }).click();
  assert.equal(await label('分辨率路径').inputValue(), 'quality');
  assert.equal(await label('参数值 1').inputValue(), 'png');
  await shot('image-parameters');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('mobile-image-setup');
  assert(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth));
  await page.setViewportSize({ width: 1280, height: 720 });
  await click('基础配置');
  const imageKey = randomUUID();
  await label('API Key').fill(imageKey);
  await click('校验并预览');
  const plan = await page.locator('#preview').innerText();
  assert(!plan.includes(imageKey));
  assert.deepEqual(JSON.parse(plan)[0].body, {
    n: 1,
    quality: 'auto',
    output_format: 'png',
    model: 'gpt-image-2.5-flare',
    prompt: '[示例提示词]',
  });
  await click('保存');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await page
    .locator('article')
    .filter({ hasText: imageName })
    .getByRole('button', { name: '编辑', exact: true })
    .click();
  assert.equal(await label('API Key').inputValue(), '');
  assert.equal(await label('请求地址').inputValue(), 'http://mock:9090/v1/images/generations');
  await click('保存');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await click('连接');
  const editRow = (name: string) =>
    page
      .locator('article')
      .filter({ hasText: name })
      .getByRole('button', { name: '编辑', exact: true })
      .click();
  const vendorName = '独立厂商 ' + uid;
  await editRow(imageName);
  assert.equal(await page.locator('dialog input:visible, dialog select:visible').count(), 3);
  assert.equal(await label('API Key').inputValue(), '');
  assert.equal(await label('API Key').getAttribute('placeholder'), '留空保留原密钥');
  await label('厂商名称').fill(vendorName);
  await shot('connection-edit');
  await page.locator('dialog summary').click();
  await label('超时（秒）').fill('415');
  await label('并发上限').fill('3');
  await click('保存');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await page.locator('article').filter({ hasText: vendorName }).waitFor();
  await click('模型');
  await editRow(imageName);
  assert.equal(await label('配置名称').inputValue(), imageName);
  assert.equal(await label('请求地址').inputValue(), 'http://mock:9090/v1/images/generations');
  await label('配置名称').fill(imageName + ' 新');
  await click('保存');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await page
    .locator('article')
    .filter({ hasText: imageName + ' 新' })
    .waitFor();
  await click('连接');
  await editRow(vendorName);
  assert.equal(await label('厂商名称').inputValue(), vendorName);
  await page.locator('dialog summary').click();
  assert.equal(await label('超时（秒）').inputValue(), '415');
  assert.equal(await label('并发上限').inputValue(), '3');
  assert.equal(await label('认证方式').inputValue(), 'bearer');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('connection-advanced-mobile');
  assert(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByTitle('关闭', { exact: true }).click();
  await click('新建连接');
  await page.locator('dialog summary').click();
  await label('厂商预设').selectOption('阿里百炼');
  assert.equal(await label('基础地址').inputValue(), 'https://dashscope.aliyuncs.com');
  await label('厂商名称').fill(conn);
  await label('基础地址').fill('http://mock:9090');
  await label('API Key').fill(randomUUID());
  await click('保存');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  const models = [
    ['Chat Completions', '通义千问'],
    ['Qwen TTS', '千问语音'],
    ['Qwen Omni Realtime', '千问实时'],
  ];
  for (const [p, name] of models) {
    await click('新建模型');
    assert.equal(
      await page.locator('dialog select').first().locator('option:checked').innerText(),
      conn,
    );
    await page.locator('dialog select').nth(1).selectOption(p);
    await label('显示名称').fill(name);
    await label('稳定别名').fill(
      name === models[0][1] ? 'text-' + uid : p === 'Qwen TTS' ? 'tts-' + uid : 'live-' + uid,
    );
    await label('上游模型 ID').fill('sample');
    if (p === 'Qwen Omni Realtime') await shot('live-config');
    await click('校验并预览');
    await page.locator('#preview').waitFor();
    assert(!(await page.locator('#preview').innerText()).includes('?key='));
    await click('保存');
    await page.locator('dialog').waitFor({ state: 'hidden' });
  }
  await click('项目接入');
  const sdk = page.getByRole('link', { name: '统一 TypeScript SDK ↓' });
  assert.equal(await sdk.getAttribute('href'), '/gateway.ts');
  await sdk.scrollIntoViewIfNeeded();
  await shot('project-sdk');
  const [downloaded] = await Promise.all([page.waitForEvent('download'), sdk.click()]);
  assert.equal(downloaded.suggestedFilename(), 'gateway.ts');
  assert.equal(await downloaded.failure(), null);
  for (const file of ['client.ts', 'client.ps1'])
    assert(await page.locator('a[download][href="/' + file + '"]').isVisible());
  await click('签发令牌');
  for (const name of ['文本', '语音合成', '实时语音'])
    await page.locator('dialog').getByLabel(name, { exact: true }).check();
  await page.getByTitle('关闭').click();
  await click('文本');
  await label('文本模型').selectOption('text-' + uid);
  await label('文本消息').fill('描写清晨的山峦');
  await click('发送');
  await btn('转语音').waitFor();
  await shot('text');
  await click('转语音');
  await label('语音合成模型').selectOption('tts-' + uid);
  assert((await label('朗读文本').inputValue()).includes('清晨'));
  await click('合成语音');
  await page.locator('audio').waitFor();
  await page.waitForFunction(() => document.querySelector('audio')?.duration === 1);
  await shot('speech');
  const download = page.waitForEvent('download');
  await page.getByText('下载音频').click();
  assert(!(await (await download).failure()));
  await click('实时语音');
  await label('实时语音模型').selectOption('live-' + uid);
  await click('连接会话');
  await click('开始说话');
  await btn('结束发言').waitFor();
  await page.waitForTimeout(650);
  await shot('recording');
  assert(
    await page
      .locator('.micMark svg')
      .evaluate(
        (el) => getComputedStyle(el).color !== getComputedStyle(el.parentElement!).backgroundColor,
      ),
  );
  await click('结束发言');
  await page.getByText('Qwen live OK').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('mobile-live');
  await click('开始说话');
  await btn('结束发言').waitFor();
  await page.waitForTimeout(300);
  await click('文本');
  await shot('mobile-text');
  await click('实时语音');
  await btn('连接会话').waitFor();
  await click('语音合成');
  await shot('mobile-speech');
  await click('图像');
  await shot('mobile-image');
  assert.deepEqual(errors, []);
  console.log(
    'PASS vendor setup, model previews, scopes, text to speech, playable WAV download, fake microphone WebSocket, navigation cleanup and mobile',
  );
} catch (e) {
  console.log(errors, await page.locator('strong').allTextContents());
  throw e;
} finally {
  await browser.close();
}
