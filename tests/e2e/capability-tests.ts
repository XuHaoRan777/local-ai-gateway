import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { model, stats, studio } from '../integration/public-helpers.ts';
import { edit } from '../integration/verification.ts';
import { navigate } from './navigation.ts';

export async function checkCapabilityTests(page: Page) {
  const text = 'ui-check-text',
    live = 'ui-check-live';
  await model(text, 'Chat Completions', false);
  await edit(text, {}, { upstream: 'gpt-6.3-astra', vision: true });
  await model(live, 'OpenAI Realtime', false);
  const mic = await page.evaluateHandle(() => {
    const tracks: MediaStreamTrack[] = [];
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await get(constraints);
      tracks.push(...stream.getAudioTracks());
      return stream;
    };
    return tracks;
  });
  const actions: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/studio/capability-tests') && request.method() !== 'GET')
      actions.push(request.method());
  });
  await page.setViewportSize({ width: 1061, height: 720 });
  await navigate(page, '文本', '设置');
  const modal = page.locator('dialog[open]');
  const open = () => page.getByRole('button', { name: '能力测试', exact: true }).click();
  const click = (name: string) => modal.getByRole('button', { name, exact: true }).click();
  const check = (name: string) => modal.getByRole('checkbox', { name, exact: true }).check();
  const shot = async (name: string) => {
    assert(
      await modal.evaluate(
        (d) => d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight,
      ),
    );
    await page.screenshot({ path: '.local/reports/capability-tests-' + name + '.png' });
  };
  const before = await stats();
  await open();
  await modal.getByText('隔离模拟').waitFor();
  await modal.getByLabel('单项能力').selectOption('chat');
  assert.equal(await modal.locator('article').count(), 1);
  await click('刷新');
  await click('指定模型');
  await modal.getByLabel('测试模型').selectOption(text);
  await check('普通生成');
  await modal.getByLabel('单项能力').selectOption('');
  await check('多图顺序');
  await shot('select');
  await click('核对清单');
  await modal.getByText('超出上限 · 不发送').waitFor();
  assert.equal(await modal.getByRole('img').count(), 2);
  assert((await modal.innerText()).includes('http://mock:9090'));
  await shot('confirm');
  await click('移除多图顺序');
  assert.equal(await modal.locator('article').count(), 1);
  await click('返回选择');
  await check('多图顺序');
  await click('核对清单');
  assert.deepEqual(actions, []);
  assert.deepEqual(await stats(), before);
  await click('确认并发送');
  await modal.getByText('批次结束').waitFor();
  await modal.getByText('模拟 · 未发 · 已跳过').waitFor();
  await click('核对调用');
  await modal.locator('.testLookup .recordUsage').waitFor();
  assert.equal((await stats())['/v1/chat/completions'], (before['/v1/chat/completions'] ?? 0) + 1);
  assert.deepEqual(actions, ['POST', 'POST']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await shot('results');
  await click('重新选择');
  await modal.getByText('最近验证 · 通过', { exact: true }).first().click();
  await modal.getByText('模拟 · 通过', { exact: true }).first().waitFor();
  await modal.getByLabel('测试类别').selectOption('realtime');
  await modal.getByLabel('测试模型').selectOption(live);
  await check('双向对话 · 手动断句');
  await check('双向对话 · 自动断句');
  await click('核对清单');
  await modal.getByLabel('次数上限').fill('2');
  await click('确认并发送');
  await modal.getByText('开始收音', { exact: true }).waitFor();
  assert.equal(await mic.evaluate((t) => t.length), 0);
  await click('开始收音');
  await modal.getByText('结束发言并提交').waitFor();
  assert.equal(await mic.evaluate((t) => t[0].readyState), 'live');
  await modal
    .getByRole('status')
    .getByText(/总外呼 1/)
    .waitFor();
  await click('停止测试');
  await modal.getByText('已停止后续测试').waitFor();
  await modal.getByText('模拟 · 未发 · 已跳过').waitFor();
  assert.deepEqual(actions, ['POST', 'POST', 'POST', 'POST', 'DELETE']);
  assert.equal(await mic.evaluate((t) => t[0].readyState), 'ended');
  await modal.locator('[data-state="cancelled"], [data-state="unknown"]').waitFor();
  await shot('stop');
  await click('重新选择');
  await check('双向对话 · 手动断句');
  await check('双向对话 · 自动断句');
  await click('核对清单');
  await modal.getByLabel('次数上限').fill('2');
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/studio/capability-tests') && r.status() === 201,
  );
  await click('确认并发送');
  const { batchId } = await (await created).json();
  await modal.getByText('开始收音', { exact: true }).waitFor();
  await click('开始收音');
  await modal.getByText('结束发言并提交').waitFor();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await modal.getByText('已停止后续测试').waitFor();
  assert.equal(await mic.evaluate((t) => t[1].readyState), 'ended');
  const abandoned = await studio('capability-tests/' + batchId, undefined, 'GET');
  assert.equal(abandoned.stopped, true);
  assert.equal(abandoned.items[1].status, 'skipped');
  assert.deepEqual(actions.slice(5), ['POST', 'POST', 'DELETE']);
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  await mic.dispose();
  await studio('models/' + text, undefined, 'DELETE');
  await studio('models/' + live, undefined, 'DELETE');
  console.log(
    'PASS capability picker, zero-call preview, confirmation and limit, log lookup, explicit microphone and stop',
  );
}
