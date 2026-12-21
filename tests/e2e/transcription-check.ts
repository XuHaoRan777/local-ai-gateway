import assert from 'node:assert/strict';
import type { Browser } from 'playwright-core';
import { navigate } from './navigation.ts';
import { baseURL, mock, model, stats, studio } from '../integration/public-helpers.ts';

export async function checkSettingsTranscription(browser: Browser) {
  const alias = 'trial-asr';
  await model(alias, 'OpenAI Transcription', false);
  const bytes = Buffer.from(await (await fetch(mock + '/voice.wav')).arrayBuffer());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  context.setDefaultTimeout(6000);
  const page = await context.newPage(),
    editor = await context.newPage();
  const path = '/studio/audio/transcriptions/test';
  const errors: string[] = [];
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') sent.push(new URL(r.url()).pathname);
  });
  for (const tab of [page, editor]) {
    tab.on('pageerror', (e) => errors.push(e.message));
    await tab.goto(baseURL);
    await navigate(tab, '语音识别', '设置');
  }
  const row = page.getByRole('row').filter({ hasText: alias });
  const open = row.getByRole('button', { name: '试转写' });
  const dialog = page.getByRole('dialog', { name: '试转写' });
  const send = dialog.getByRole('button', { name: '确认发送并试转写' });
  const choose = async (flag = 'GOOD') => {
    const buffer = Buffer.from(bytes);
    buffer.write(flag, buffer.length - 4);
    await dialog
      .locator('input[type=file]')
      .setInputFiles({ name: 'secret-name.wav', mimeType: 'audio/wav', buffer });
    await dialog.getByText('secret-name.wav').waitFor();
  };
  const close = async () => {
    const loaded = page.waitForResponse('**/studio/settings');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await (await loaded).finished();
  };
  const submit = async (status: number) => {
    const response = page.waitForResponse('**' + path);
    await send.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    const r = await response;
    assert(r.request().headers()['x-studio-target']);
    assert.equal(r.status(), status);
  };
  await page.getByText(/外部调用使用默认模型/).waitFor();
  const current = page
    .getByRole('row')
    .filter({ hasText: 'OpenAI Transcription' })
    .filter({ hasNotText: alias });
  await current.getByRole('switch').click();
  await page.getByText(/默认模型或连接已停用/).waitFor();
  assert(await current.getByRole('button', { name: '试转写' }).isDisabled());
  await current.getByRole('switch').click();
  await page.getByText(/外部调用使用默认模型/).waitFor();
  await current.getByLabel('编辑', { exact: true }).click();
  await page.getByRole('dialog').getByLabel('设为默认').uncheck();
  await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText(/尚未设置默认模型/).waitFor();
  await current.getByRole('button', { name: '设为默认' }).click();
  await page.getByText(/外部调用使用默认模型/).waitFor();
  await open.click();
  await choose();
  await dialog.getByText(/可能产生费用/).waitFor();
  await dialog.getByText(/发送至 http:\/\/mock:9090\/v1\/audio\/transcriptions/).waitFor();
  const url = await dialog.locator('audio').evaluate(async (audio: HTMLAudioElement) => {
    await audio.play();
    audio.pause();
    return audio.src;
  });
  await close();
  await page.waitForFunction(
    async (src) =>
      !(await fetch(src).then(
        () => true,
        () => false,
      )),
    url,
  );
  await open.click();
  assert(await send.isDisabled());
  await choose();
  assert.deepEqual(sent, []);
  await submit(200);
  await dialog.getByText('早上好', { exact: true }).waitFor();
  assert.equal(sent.length, 1);
  await close();
  await row.getByText('验证成功').waitFor();
  await row.getByText('待验证').waitFor();
  await row.getByText(/模拟 ·/).waitFor();
  await open.click();
  await choose('FAIL');
  await submit(502);
  await dialog
    .getByRole('alert')
    .filter({ hasText: /有效的识别文本/ })
    .waitFor();
  await close();
  await row.getByText('验证失败').waitFor();
  await row.getByText(/响应格式异常/).waitFor();
  await open.click();
  await choose('NONE');
  await submit(200);
  await dialog.getByText(/未识别出文字/).waitFor();
  await page.screenshot({ path: '.local/reports/transcription-dialog.png' });
  await close();
  assert.equal(sent.length, 3);
  await page.screenshot({ path: '.local/reports/transcription-checks.png' });

  await open.click();
  await choose();
  const edit = editor.getByRole('row').filter({ hasText: alias });
  await edit.getByLabel('编辑', { exact: true }).click();
  const modal = editor.getByRole('dialog');
  await modal.getByLabel('请求地址').fill('http://mock:9090/changed');
  await modal.getByRole('button', { name: '保存', exact: true }).click();
  await edit.getByText('http://mock:9090/changed').waitFor();
  const before = await stats();
  await submit(409);
  await dialog
    .getByRole('alert')
    .filter({ hasText: /重新选择录音/ })
    .waitFor();
  assert(await send.isDisabled());
  assert(await dialog.getByRole('button', { name: '更换录音' }).isDisabled());
  await close();
  await row.getByText(/已过期/).waitFor();
  assert.equal(sent.length, 4);
  assert.deepEqual(await stats(), before);
  await row.getByRole('button', { name: '试用', exact: true }).click();
  await page.getByRole('button', { name: '开始识别' }).waitFor();
  assert.equal(sent.length, 4);
  assert.deepEqual(errors, []);
  await context.close();
  await studio('models/' + alias, undefined, 'DELETE');
  console.log(
    'PASS desktop ASR confirmation, playback, cleanup, retry, empty text, stale target and trial navigation',
  );
}
