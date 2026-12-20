import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import type { Page, Request, Locator } from 'playwright-core';
import { preset } from '../../packages/contracts/index.ts';

// 在按次隔离的工作台中截住文档和助手，观察取消、同站、换站与缺站四条分支。
export async function checkDraftSafety(page: Page) {
  const dialog = page.locator('dialog[open]');
  const apiKey = dialog.getByLabel('API Key', { exact: true });
  const identify = dialog.getByRole('button', { name: '从粘贴内容生成' });
  const entered = randomUUID();
  const generated: string[] = [];
  let base = 'https://first.invalid';
  const assist = '**/studio/assist';
  await page.route(assist, (route) => {
    generated.push(route.request().postDataJSON().text);
    return route.fulfill({ json: { template: preset('OpenAI'), upstream: 'fixture', base } });
  });
  await page.getByRole('button', { name: '从文档添加' }).click();
  await dialog.getByLabel('接口文档').fill('第一次识别');
  await identify.click();
  await apiKey.fill(entered);
  for (const origin of ['https://first.invalid', 'https://second.invalid', '']) {
    base = origin;
    await dialog.getByRole('button', { name: 'AI 配置' }).click();
    await dialog.getByLabel('接口文档').fill('手填 ' + entered);
    await identify.click();
    await apiKey.waitFor();
    assert.equal(generated.at(-1), '手填 {{apiKey}}');
    if (origin === 'https://first.invalid') {
      assert.equal(await apiKey.inputValue(), entered);
    } else {
      assert.equal(await apiKey.inputValue(), '');
      await dialog.getByText(/接口站点已变化或未确定/).waitFor();
      await apiKey.fill(entered);
    }
  }
  await page.keyboard.press('Escape');
  const doc = '**/studio/image-models/document';
  let release!: () => void;
  const ready = new Promise<void>((r) => {
    release = r;
  });
  await page.route(
    doc,
    async (route) => {
      await ready;
      await route.fulfill({ json: { text: '关闭后不得发送' } });
    },
    { times: 1 },
  );
  await page.getByRole('button', { name: '从文档添加' }).click();
  await dialog.getByLabel('文档网址').fill('https://docs.invalid/image');
  const start = page.waitForRequest(doc);
  const finished = page.waitForResponse(doc);
  await dialog.getByRole('button', { name: '从网址生成' }).click();
  await start;
  await dialog.getByText('正在读取网页…').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  release();
  await (await finished).finished();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  assert.equal(generated.length, 4);
  await page.unroute(assist);
}

export async function checkCancellations(page: Page, row: Locator) {
  const sent: string[] = [];
  const observe = (r: Request) => {
    if (r.method() !== 'GET') sent.push(new URL(r.url()).pathname);
  };
  const rowAlias = await row.locator('th small').textContent();
  page.on('request', observe);
  for (const [action, message] of [
    [row.getByTitle('测连通'), /HEAD/],
    [row.getByRole('button', { name: '测试生图' }), /费用/],
    [row.getByTitle('删除', { exact: true }), /删除/],
  ] as const) {
    const confirm = page.waitForEvent('dialog');
    const clicked = action.click();
    const notice = await confirm;
    assert.match(notice.message(), message);
    await notice.dismiss();
    await clicked;
  }
  await row.getByTitle('试用图生图（打开工作台）').click();
  await page.locator('main.workspace').waitFor();
  assert.equal(await page.getByLabel('生图模型').inputValue(), rowAlias);
  page.off('request', observe);
  assert.deepEqual(sent, []);
}
