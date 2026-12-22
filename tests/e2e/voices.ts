import assert from 'node:assert/strict';
import type { Browser, Request } from 'playwright-core';
import { navigate } from './navigation.ts';
import { baseURL, model, stats, studio } from '../integration/public-helpers.ts';
import { checkView } from './visual.ts';

export async function checkVoicePicker(browser: Browser) {
  const alias = 'qwen3-tts-flash';
  await model(alias, 'Qwen TTS', false);
  await model('voice-preview', 'OpenAI Speech', false);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  context.setDefaultTimeout(7000);
  const editor = await context.newPage();
  const page = await context.newPage();
  const sent: Request[] = [];
  const errors: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') sent.push(r);
  });
  page.on('pageerror', (e) => errors.push(e.message));
  const path = '/studio/audio/speech';
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const select = (name: string) => page.getByRole('combobox', { name, exact: true });
  const audition = button('试听音色');
  const speaker = select('选择音色');
  const input = page.getByRole('textbox', { name: '朗读文本' });
  const current = page.locator('main.modality:not([hidden])');
  // 模拟 WAV 只有一秒，放慢本地播放以便实际点击停止并验证换音时的释放。
  await page.addInitScript(() => {
    document.addEventListener(
      'play',
      (event) => {
        if (event.target instanceof HTMLAudioElement) event.target.playbackRate = 0.25;
      },
      true,
    );
  });
  await page.goto(baseURL);
  await navigate(page, '语音合成', '工作台');
  await select('语音合成模型').selectOption(alias);
  assert.equal(await speaker.inputValue(), 'Cherry');
  await input.fill('  ');
  assert(await audition.isDisabled());
  await input.fill('字'.repeat(601));
  assert(await audition.isDisabled());
  await input.fill('  山谷里的清晨。  ');
  await select('语言').selectOption('上海话');
  await select('风格').selectOption('沉稳');
  await current.getByText(/没有符合全部条件/).waitFor();
  assert((await audition.isDisabled()) && (await button('合成语音').isDisabled()));
  await button('清除筛选').click();
  await select('语言').selectOption('普通话');
  await select('风格').selectOption('沉稳');
  await select('参数能力').selectOption('WAV');
  assert.equal(await speaker.inputValue(), '');
  await speaker.selectOption('Eldric Sage');
  assert.deepEqual(
    await speaker
      .locator('option')
      .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value)),
    ['Eldric Sage', 'Andre'],
  );
  await current.getByText(/可能计费/).waitFor();
  assert.equal(sent.length, 0);
  const response = page.waitForResponse('**' + path);
  await audition.evaluate((el: HTMLButtonElement) => {
    el.click();
    el.click();
  });
  const res = await response;
  assert.equal(res.status(), 200);
  assert.deepEqual(res.request().postDataJSON(), {
    model: alias,
    voice: 'Eldric Sage',
    input: '  山谷里的清晨。  ',
  });
  assert(res.request().headers()['x-studio-target']);
  const audio = current.locator('audio');
  await button('停止播放').click();
  const url = await audio.evaluate(async (a: HTMLAudioElement) => {
    if (!a.paused) throw new Error('试听未停止');
    await a.play();
    a.pause();
    return a.src;
  });
  assert.equal(sent.length, 1);
  await checkView(page, '文本试听', 'main.modality:not([hidden])', '.primary, a');
  await page.screenshot({ path: '.local/reports/voice-preview.png' });
  const old = await audio.elementHandle();
  await audio.evaluate((a: HTMLAudioElement) => a.play());
  await speaker.selectOption('Andre');
  await audio.waitFor({ state: 'detached' });
  assert(await old!.evaluate((a) => (a as HTMLAudioElement).paused && !a.hasAttribute('src')));
  await old!.dispose();
  await page.waitForFunction(
    async (src) =>
      !(await fetch(src).then(
        () => true,
        () => false,
      )),
    url,
  );
  await select('语音合成模型').selectOption('voice-preview');
  assert.equal(await speaker.inputValue(), 'alloy');
  assert.equal(await select('参数能力').inputValue(), '');
  await input.fill('留存普通成品');
  await button('合成语音').click();
  const product = await current.getByRole('link', { name: '下载音频' }).getAttribute('href');
  assert(product && !sent.at(-1)?.headers()['x-studio-target']);
  await input.fill('broken-audio');
  await audition.click();
  await current.getByRole('alert').filter({ hasText: 'FORMAT' }).waitFor();
  assert.equal(await current.getByRole('link', { name: '下载音频' }).getAttribute('href'), product);
  await input.fill('verify-delayed');
  await audition.click();
  await button('取消试听').waitFor();
  assert((await speaker.isDisabled()) && (await select('语音合成模型').isDisabled()));
  await button('取消试听').click();
  await current.getByRole('alert').filter({ hasText: '已取消' }).waitFor();
  await input.fill('仅向原模型发送');
  await editor.goto(baseURL);
  // 从合成工作台进入对应设置，避免先加载图像设置又立即卸载。
  await navigate(editor, '语音合成', '工作台');
  const [settings] = await Promise.all([
    editor.waitForResponse('**/studio/settings'),
    navigate(editor, '设置'),
  ]);
  assert.equal(settings.status(), 200);
  assert((await settings.json()).models.some((m: { alias: string }) => m.alias === 'voice-preview'));
  const row = editor.getByRole('row').filter({ hasText: 'voice-preview' });
  await row.getByLabel('编辑', { exact: true }).click();
  const modal = editor.getByRole('dialog');
  await modal.getByLabel('请求地址').fill('http://mock:9090/changed');
  await modal.getByRole('button', { name: '保存', exact: true }).click();
  await row.getByText('http://mock:9090/changed').waitFor();
  const before = await stats();
  const conflict = page.waitForResponse('**' + path);
  await audition.click();
  assert.equal((await conflict).status(), 409);
  await current.getByRole('alert').filter({ hasText: '重选音色' }).waitFor();
  assert((await audition.isDisabled()) && (await speaker.isDisabled()));
  assert.deepEqual(await stats(), before);
  assert.equal(sent.length, 5);
  await button('刷新音色目录').click();
  await page.waitForFunction(
    () =>
      !document.querySelector<HTMLSelectElement>('main:not([hidden]) select[aria-label=选择音色]')
        ?.disabled,
  );
  assert.equal(await speaker.inputValue(), '');
  assert(await audition.isDisabled());
  await speaker.selectOption('echo');
  assert(await audition.isEnabled());
  // 改址和默认重排同时发生，焦点刷新不能沿用旧文本直接发送。
  await row.getByLabel('编辑', { exact: true }).click();
  await modal.getByLabel('请求地址').fill('http://mock:9090/reordered');
  await modal.getByLabel('音色列表').fill('nova, alloy, echo');
  await modal.getByRole('button', { name: '保存', exact: true }).click();
  await row.getByText('http://mock:9090/reordered').waitFor();
  const order: string[] = [];
  page.on('request', (r) => {
    const route = new URL(r.url()).pathname;
    if (route === '/studio/models' || route === '/studio/voices') order.push(route);
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await button('确认当前音色').waitFor();
  assert.deepEqual(order, ['/studio/voices', '/studio/models']);
  assert.equal(await speaker.inputValue(), 'nova');
  assert((await audition.isDisabled()) && (await button('合成语音').isDisabled()));
  await button('确认当前音色').click();
  assert(await audition.isEnabled());
  assert.equal(await input.inputValue(), '仅向原模型发送');
  await page.route('**/studio/voices', async (route) => {
    // route.fetch 不保证携带浏览器的 Sec-Fetch-Site，显式通过同源测试助手取目录。
    const data = await studio('voices', undefined, 'GET');
    for (const v of data.voices) delete v.targetRef;
    await route.fulfill({ json: data });
  });
  await button('刷新音色目录').click();
  await current.getByText(/发送目标或音色已变化/).waitFor();
  await speaker.selectOption('alloy');
  await current.getByText(/缺少试听标识/).waitFor();
  assert(await audition.isDisabled());
  assert.equal(sent.length, 5);
  assert.deepEqual(errors, []);
  await context.close();
  for (const name of [alias, 'voice-preview']) await studio('models/' + name, undefined, 'DELETE');
  console.log(
    'PASS voice filters, explicit preview, stop, replay, cleanup, cancellation, stale and missing target',
  );
}
