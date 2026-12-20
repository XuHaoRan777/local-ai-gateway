import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { navigate } from './navigation.ts';
import type { Browser, Page, Request, Locator } from 'playwright-core';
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

// 延迟另一个模型的回复，覆盖反复从设置点同一项试用、取消和确认切换。
export async function checkTextTrial(browser: Browser, target: string) {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: { model: string; messages: unknown[] }[] = [];
  const dialogs: string[] = [];
  let accept = false;
  page.on('dialog', async (d) => {
    dialogs.push(d.message());
    if (accept) await d.accept();
    else await d.dismiss();
  });
  const select = page.getByLabel('文本模型', { exact: true });
  const input = page.getByLabel('文本消息', { exact: true });
  async function trial() {
    await navigate(page, '文本', '设置');
    await page
      .getByRole('row')
      .filter({ has: page.getByText(target, { exact: true }) })
      .getByText('试用', { exact: true })
      .click();
    await select.waitFor();
  }
  try {
    await page.route('**/studio/chat/completions', async (r) => {
      const body = r.request().postDataJSON();
      calls.push(body);
      if (body.model !== target) await pending;
      await r.fulfill({
        json: { choices: [{ message: { role: 'assistant', content: '本轮回复' } }], usage: {} },
      });
    });
    await page.goto('http://127.0.0.1:18787/');
    await trial();
    assert.equal(await select.inputValue(), target);
    const other = await select.evaluate(
      (el, alias) =>
        Array.from((el as HTMLSelectElement).options).find((o) => o.value && o.value !== alias)
          ?.value,
      target,
    );
    assert(other);
    await select.selectOption(other);
    const otherName = await select.locator('option:checked').innerText();
    await input.fill('上一会话');
    await input.press('Control+Enter');
    await page.getByText('正在等待模型回复…').waitFor();
    await trial();
    await page.getByText(/本次未切换模型/).waitFor();
    assert.equal(await select.inputValue(), other);
    assert.equal(dialogs.length, 0);
    release();
    await page.getByText('本轮回复', { exact: true }).waitFor();
    assert.equal(await page.locator('.turn .byline').last().innerText(), otherName);
    await trial();
    assert.equal(await select.inputValue(), other);
    assert.equal(await page.locator('.turn').count(), 2);
    accept = true;
    await trial();
    assert.equal(dialogs.length, 2);
    assert(dialogs.every((x) => x.includes('切换模型将清空会话')));
    assert.equal(await select.inputValue(), target);
    assert.equal(await page.locator('.turn').count(), 0);
    await input.fill('新会话');
    await input.press('Control+Enter');
    await page.getByText('本轮回复', { exact: true }).waitFor();
    assert.deepEqual(calls, [
      { model: other, messages: [{ role: 'user', content: '上一会话' }] },
      { model: target, messages: [{ role: 'user', content: '新会话' }] },
    ]);

    // 新开会话默认选中 A。模拟其他标签页将默认项改为 B，已有对话仍应留在 A。
    await page.reload();
    await navigate(page, '文本', '工作台');
    assert.equal(await select.inputValue(), target);
    await input.fill('默认模型首轮');
    await input.press('Control+Enter');
    await page.getByText('本轮回复', { exact: true }).waitFor();
    const catalog = [target, other].map((alias, i) => ({
      kind: 'text',
      alias,
      name: i ? '新默认' : '原默认',
      primary: i === 1,
      voices: [],
    }));
    await page.route('**/studio/models', (r) =>
      r.fulfill({ json: { models: [], helpers: [], catalog } }),
    );
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await select.locator('option').filter({ hasText: '新默认' }).waitFor({ state: 'attached' });
    assert.equal(await select.inputValue(), target);
    await input.fill('继续');
    await input.press('Control+Enter');
    await page.locator('.turnTools').nth(1).waitFor();
    assert.equal(calls.at(-1)?.model, target);
    assert.equal(calls.at(-1)?.messages.length, 3);
  } finally {
    release();
    await page.close();
  }
}
