import assert from 'node:assert/strict';
import { chromium, type Request } from 'playwright-core';
import { baseURL, stats } from '../integration/public-helpers.ts';
import { navigate } from './navigation.ts';
import { checkView } from './visual.ts';

export async function checkDesignDesktop() {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.setDefaultTimeout(9000);
    const alias = 'qwen-audio-3.1-tts-plus';
    const path = '/studio/voice-designs';
    const sent: Request[] = [];
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => {
      if (r.url().includes(path) && r.method() !== 'GET') sent.push(r);
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const field = (name: string) => page.getByRole('textbox', { name, exact: true });
    const panel = page.locator('.voiceDesigns');
    const screenshot = async (name: string) => {
      await checkView(page, name, '.voiceDesigns');
      await page.screenshot({ path: '.local/reports/design-' + name + '.png' });
    };
    const release = async (src: string) => {
      await page.waitForFunction(
        async url => !(await fetch(url).then(() => true, () => false)), src,
      );
    };
    await page.goto(baseURL);
    await navigate(page, '语音合成', '工作台');
    await field('朗读文本').fill('普通合成仍在编辑');
    await button('设计音色').click();
    await page.getByLabel('音色设计模型').selectOption(alias);
    const create = button('创建并预览');
    await field('声音描述').fill('虚构的成年讲解员，声音明亮，语气轻快。');
    await field('试听文本').fill('不足十五个字');
    assert(await create.isDisabled());
    await field('试听文本').fill('清晨的微风吹过树梢，远处传来了清脆的鸟鸣。');
    await screenshot('form');
    const before = await stats();
    page.once('dialog', dialog => dialog.dismiss());
    await create.click();
    assert.equal(sent.length, 0);
    assert.deepEqual(await stats(), before);
    page.once('dialog', dialog => dialog.accept());
    await create.evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
    await panel.getByRole('heading', { name: '审核中' }).waitFor();
    assert.equal(sent.length, 1);
    const { id, model } = sent[0].postDataJSON();
    assert.equal(model, alias);
    assert(sent[0].headers()['x-studio-target']);
    assert.equal(await button('合成试听').count(), 0);
    const preview = panel.getByLabel('音色预览');
    const url = await preview.evaluate(async (a: HTMLAudioElement) => {
      await a.play();
      a.pause();
      return a.src;
    });
    await button('核对本地记录').click();
    await panel.getByText(/创建请求 ID/).waitFor();
    assert.equal(sent.length, 1);
    await button('刷新审核状态').click();
    await panel.getByRole('heading', { name: '审核通过' }).waitFor();
    await field('设计音色朗读文本').fill('一段自选朗读文本。');
    await button('合成试听').click();
    const link = panel.getByRole('link', { name: '下载 WAV' });
    const product = await link.getAttribute('href');
    assert(product);
    assert.equal(sent.length, 3);
    assert.equal(sent[2].url(), baseURL + path + '/' + id + '/speech');
    assert.deepEqual(sent[2].postDataJSON(), { input: '一段自选朗读文本。' });
    const download = page.waitForEvent('download');
    await link.click();
    assert(!(await (await download).failure()));
    await page.setViewportSize({ width: 1440, height: 900 });
    await screenshot('ready');
    await button('返回普通合成').click();
    assert.equal(await field('朗读文本').inputValue(), '普通合成仍在编辑');
    await release(url);
    await release(product);
    await button('设计音色').click();
    await button('选择音色 ' + id).click();
    assert.equal(await panel.locator('audio').count(), 0);
    await field('设计音色朗读文本').fill('pcm-wait');
    const pending = page.waitForRequest('**' + path + '/' + id + '/speech');
    await button('合成试听').click();
    await pending;
    await button('取消合成').click();
    await panel.getByRole('alert').filter({ hasText: '已取消合成' }).waitFor();
    assert.equal(await panel.locator('audio').count(), 0);
    const prior = await stats();
    page.once('dialog', dialog => dialog.dismiss());
    await button('删除音色').click();
    assert.equal(sent.length, 4);
    assert.equal((await stats()).delete_voice, prior.delete_voice);
    // 网关已执行，浏览器未收到回执。不能从旧列表重新选中并继续使用。
    await page.evaluate(url => {
      const original = window.fetch;
      window.fetch = async (input, init) => {
        const response = await original(input, init);
        if (input === url && init?.method === 'DELETE' && response.ok) {
          window.fetch = original;
          throw new TypeError('QA lost delete response');
        }
        return response;
      };
    }, path + '/' + id);
    page.once('dialog', dialog => dialog.accept());
    await button('删除音色').click();
    await panel.getByRole('heading', { name: '待核对' }).waitFor();
    assert.equal(await button('选择音色 ' + id).count(), 0);
    assert.equal(await button('合成试听').count(), 0);
    assert.equal(await button('删除音色').count(), 0);
    await button('核对本地记录').click();
    await panel.getByText('本地已永久停用 · 厂商删除结果为已删除').waitFor();
    assert.equal((await stats()).delete_voice, (prior.delete_voice ?? 0) + 1);
    assert.equal(sent.length, 5);
    assert.equal(sent[4].method(), 'DELETE');
    assert(sent.every(r => r.headers()['x-studio-target'] === sent[0].headers()['x-studio-target']));
    assert.equal(await button('合成试听').count(), 0);
    await screenshot('deleted');
    assert.deepEqual(errors, []);
    console.log('PASS desktop voice design, preview, review, WAV, cleanup, explicit confirmations');
  } finally {
    await browser.close();
  }
}
