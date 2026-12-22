import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium, type Page } from 'playwright-core';
import { code, bearer, send, path } from '../integration/project-fixture.ts';
import { baseURL, chat } from '../integration/public-helpers.ts';
import { navigate } from './navigation.ts';
import type { Headers } from '../integration/project-fixture.ts';

async function limitPanel(p: Page, clients: Headers[]) {
  const first = p.locator('.projectRow').filter({ hasText: '甲 · 图像制作' });
  const a = await first.locator('code').innerText();
  const b = await p.locator('.projectRow').filter({ hasText: '乙 · 字幕整理' }).locator('code').innerText();
  await first.getByText('限额', { exact: true }).click();
  const dialog = p.getByRole('dialog', { name: '项目调用限额' });
  const current = dialog.getByLabel('当前项目');
  const monthly = dialog.getByLabel('每月受理上限', { exact: true });
  const active = dialog.getByLabel('并发上限', { exact: true });
  const save = dialog.getByRole('button', { name: '保存限额' });
  assert.equal(await monthly.inputValue(), '');
  await active.fill('6');
  await current.selectOption(b);
  assert.equal(await active.inputValue(), '');
  const url = '**/projects/' + a + '/limits';
  for (const method of ['GET','PUT']) {
    let finish!: () => void, arrived!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    const ready = new Promise<void>(resolve => { arrived = resolve; });
    await p.route(url, async route => {
      assert.equal(route.request().method(), method);
      const result = await route.fetch({ headers: { ...route.request().headers(), 'sec-fetch-site': 'same-origin' }, maxRedirects: 0 });
      assert.equal(result.status(), 200);
      arrived();
      await wait;
      await route.fulfill({ response: result });
    }, { times: 1 });
    if (method === 'GET') await current.selectOption(a);
    else {
      await monthly.fill('0');
      await active.fill('2');
      await save.click();
    }
    await ready;
    const option = current.locator('option[value="' + a + '"]');
    if (method === 'PUT') assert(await dialog.getByText('刷新').isDisabled());
    await current.selectOption(b);
    await monthly.fill('12');
    assert.equal(await option.isDisabled(), method === 'PUT');
    assert(await save.isEnabled());
    const response = p.waitForResponse(url);
    finish();
    await response;
    await current.locator('option[value="' + a + '"]:enabled').waitFor({ state: 'attached' });
    assert.equal(await monthly.inputValue(), '12');
    assert.equal(await active.inputValue(), '');
    assert.equal(await dialog.getByText('限额已保存').count(), 0);
    await current.selectOption(a);
    await monthly.waitFor();
  }
  assert.equal(await monthly.inputValue(), '0');
  assert.equal(await active.inputValue(), '2');
  await dialog.getByText('已达上限').waitFor();
  await screenshot(p, 'limits');
  const refused = await send(chat, 429, clients[0], { messages: [{ role: 'user', content: 'limit-test' }] });
  await dialog.getByLabel('每月受理上限设为不限').click();
  await save.click();
  await dialog.getByText('限额已保存').waitFor();
  await screenshot(p, 'limits-restored');
  await p.keyboard.press('Escape');
  return refused.requestId;
}

async function projectPurposes(p: Page, clients: Headers[]) {
  const project = (name: string) => p.locator('.projectRow').filter({ hasText: name });
  const a = await project('甲 · 图像制作').locator('code').innerText();
  const b = await project('乙 · 字幕整理').locator('code').innerText();
  await project('甲 · 图像制作').getByText('用途默认项').click();
  const dialog = p.getByRole('dialog', { name: '项目用途默认项' });
  const current = dialog.getByLabel('当前项目');
  const chat = dialog.getByLabel('普通文本项目选择');
  const save = dialog.getByLabel('保存项目普通文本');
  const read = async (i: number) =>
    (await send('/v1/models?view=purposes', 200, clients[i])).purposes[0];
  await chat.waitFor();
  assert.equal(await dialog.locator('.purposeLine').count(), 11);
  assert(await current.evaluate((el) => el.clientWidth >= 400), '显示项目名和 ID');
  assert(await chat.evaluate((el) => el.clientWidth >= 155), '显示用途选择');
  await chat.selectOption('off');
  await current.selectOption(b);
  assert.equal(await chat.inputValue(), 'inherit');
  const url = '**/projects/' + a + '/purpose-defaults';
  async function delay(action: () => Promise<unknown>) {
    let received!: () => void, finish!: () => void;
    const ready = new Promise<void>((resolve) => {
      received = resolve;
    });
    const release = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await p.route(
      url,
      async (route) => {
        const result = await route.fetch({
          headers: { ...route.request().headers(), 'sec-fetch-site': 'same-origin' },
          maxRedirects: 0,
        });
        received();
        await release;
        await route.fulfill({ response: result });
      },
      { times: 1 },
    );
    const started = p.waitForRequest((r) => r.url().endsWith('/' + a + '/purpose-defaults'));
    await action();
    await started;
    await ready;
    await current.selectOption(b);
    await chat.selectOption('off');
    const response = p.waitForResponse((r) => r.url().endsWith('/' + a + '/purpose-defaults'));
    finish();
    await response;
    assert.equal(await chat.inputValue(), 'off');
    assert.equal(await dialog.getByText('普通文本已保存').count(), 0);
    assert.equal((await read(1)).alias, 'project-chat');
    await current.selectOption(a);
    await chat.waitFor();
  }
  await delay(() => current.selectOption(a));
  await chat.selectOption('assign:route-chat');
  await delay(() => save.click());
  assert.equal((await read(0)).alias, 'route-chat');
  assert.equal(await chat.inputValue(), 'assign:route-chat');
  await screenshot(p, 'assigned');
  await current.selectOption(b);
  await chat.waitFor();
  assert.equal(await chat.inputValue(), 'inherit');
  await screenshot(p, 'inherited');
  await current.selectOption(a);
  await chat.selectOption('off');
  await save.click();
  await dialog.getByText('项目停用此项').first().waitFor();
  assert.equal((await read(0)).reason, 'off');
  await screenshot(p, 'off');
  await chat.selectOption('inherit');
  await save.click();
  await dialog.getByText('全局基础默认').first().waitFor();
  await dialog
    .locator('.purposeLine')
    .first()
    .getByText(/可调用.*project-chat/)
    .waitFor();
  assert.equal((await read(0)).alias, 'project-chat');
  await screenshot(p, 'restored');
  await p.keyboard.press('Escape');
}

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const screenshot = async (p: Page, name: string) => {
  assert(
    !(await p
      .locator('input[type=password]')
      .evaluateAll((inputs) => inputs.some((el) => (el as HTMLInputElement).value.length))),
  );
  await p.screenshot({ path: '.local/reports/projects-' + name + '.png' });
};
async function confirm(page: Page, label: string) {
  const warning = page.waitForEvent('dialog').then(async (d) => {
    const text = d.message();
    await d.accept();
    return text;
  });
  await page
    .locator('.projectRow')
    .filter({ hasText: '丙 · 编辑' })
    .getByRole('button', { name: label })
    .click();
  assert.match(await warning, /排队.*外发.*计费/);
}

export async function projectDesktop() {
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--no-proxy-server'],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    p.setDefaultTimeout(8000);
    let modelPosts = 0;
    p.on('request', (r) => {
      if (r.method() === 'POST' && /\/(chat|images|audio|realtime)\//.test(r.url())) modelPosts++;
    });
    await p.goto(baseURL);
    await navigate(p, '图像', '工作台');
    const prompt = p.getByLabel('提示词', { exact: true }).first();
    await prompt.fill('保留普通草稿');
    await p.waitForFunction(() => localStorage.getItem('draft')?.includes('保留普通草稿'));
    const fake = 'aigc_' + randomBytes(32).toString('base64url');
    await prompt.fill(fake);
    await prompt.blur();
    assert(!(await p.evaluate(() => /aig[pcs]_/.test(localStorage.getItem('draft') ?? ''))));
    await p.reload();
    await prompt.waitFor();
    assert((await prompt.inputValue()) === '保留普通草稿');
    await p.evaluate((v) => localStorage.setItem('draft', JSON.stringify({ prompt: v })), fake);
    await p.reload();
    await prompt.waitFor();
    assert(!(await prompt.inputValue()));
    assert(!(await p.evaluate(() => /aig[pcs]_/.test(localStorage.getItem('draft') ?? ''))));
    await navigate(p, '设置');
    await button(p, '项目隔离').click();
    await screenshot(p, 'enable');
    await p.locator('.pairForm input').fill(code('enable'));
    const enabled = p.waitForResponse(r =>
      r.url() === baseURL + '/studio/access' && r.request().method() === 'POST');
    await button(p, '启用项目隔离').click();
    assert.equal((await enabled).status(), 200);
    await button(p, '退出工作台').waitFor();
    await navigate(p, '设置');
    await button(p, '项目管理').click();
    const clients = [];
    for (const name of ['甲 · 图像制作', '乙 · 字幕整理']) {
      await p.getByLabel('项目名称').fill(name);
      await button(p, '创建项目').click();
      const row = p.locator('.projectRow').filter({ hasText: name });
      await row.getByText('签发令牌').click();
      const token = await p.getByLabel('新令牌').inputValue();
      assert(/^aigp_[\w-]{43}$/.test(token));
      await button(p, '已保存').click();
      clients.push(bearer(token));
      await send('/v1/usage', 200, bearer(token));
      await send(path, 403, bearer(token));
    }
    await projectPurposes(p, clients);
    const first = p.locator('.projectRow').filter({ hasText: /甲 · 图像制作|丙 · 编辑/ });
    await first.getByText('改名').click();
    await p.getByLabel('项目名称').fill('丙 · 编辑');
    const denied = await limitPanel(p, clients);
    assert.equal(await p.getByLabel('项目名称').inputValue(), '丙 · 编辑');
    await button(p, '保存名称').click();
    await p.getByText('丙 · 编辑').waitFor();
    await confirm(p, '停用');
    await first.getByText('令牌暂停').waitFor();
    await send('/v1/usage', 403, clients[0]);
    await send('/v1/usage', 200, clients[1]);
    await screenshot(p, 'pair');
    await first.getByText('限额', { exact: true }).click();
    await p.getByText('项目已停用，限额只读').waitFor();
    assert(await p.getByLabel('并发上限', { exact: true }).isDisabled());
    await p.keyboard.press('Escape');
    await first.getByText('用途默认项').click();
    await p.getByText(/设置只读/).waitFor();
    assert(await p.getByLabel('普通文本项目选择').isDisabled());
    await p.keyboard.press('Escape');
    p.once('dialog', (d) => d.accept());
    await first.getByText('恢复').click();
    await first.getByText('令牌有效').waitFor();
    await send('/v1/usage', 200, clients[0]);
    await confirm(p, '撤销令牌');
    await first.getByText('无令牌').waitFor();
    await send('/v1/usage', 403, clients[0]);
    await send('/v1/usage', 200, clients[1]);
    await screenshot(p, 'revoked');
    await button(p, '恢复共享直连').click();
    await screenshot(p, 'disable');
    await p.keyboard.press('Escape');
    await p.keyboard.press('Escape');
    await navigate(p, '用量');
    await button(p, '按项目').click();
    const snapshot = p.locator('.feeTable tr').filter({ hasText: '甲 · 图像制作' });
    await snapshot.getByText('统计').click();
    const stats = p.getByRole('dialog', { name: '分组统计' });
    await stats.getByText(/PROJECT_MONTHLY_LIMIT/).waitFor();
    await screenshot(p, 'usage-summary');
    await p.keyboard.press('Escape');
    await snapshot.getByText('明细').click();
    await p.getByLabel('日志 ID').fill(denied);
    await p.getByLabel('日志 ID').press('Enter');
    await p.getByRole('button', { name: /ID.*×/ }).waitFor();
    await p.getByText('0 次调用 · — Token · 拦截 1 次').waitFor();
    await p.getByText('项目月次数已满', { exact: false }).first().waitFor();
    await p.locator('.feeTable').getByText('详情').first().click();
    await p.getByText(denied, { exact: true }).waitFor();
    const detail = p.getByRole('dialog', { name: '调用详情' });
    assert((await detail.innerText()).includes('甲 · 图像制作'));
    assert.equal(await detail.locator('dt').filter({ hasText: '总耗时' })
      .locator('xpath=following-sibling::dd[1]').innerText(), '—');
    await screenshot(p, 'limit-log');
    const locked = async () => {
      await p.getByRole('heading', { name: '解锁工作台' }).waitFor();
      assert.equal(await p.locator('.app, dialog, .feeTable, .feeFilters').count(), 0);
      assert(!(await p.locator('body').textContent())?.includes(denied));
      assert(!(await p.locator('body').textContent())?.includes('甲 · 图像制作'));
    };
    const unlock = async () => {
      await p.locator('.pairForm input').fill(code('unlock'));
      await button(p, '解锁工作台').click();
      await button(p, '退出工作台').waitFor();
    };
    // 在详情打开时从服务端撤掉当前会话，原页面的权限复查必须自动清空详情。
    await p.route('**/studio/access', async route => {
      const headers = { ...route.request().headers(), 'sec-fetch-site': 'same-origin' };
      assert.equal((await route.fetch({ method: 'DELETE', headers })).status(), 200);
      const expired = await route.fetch({ headers });
      assert.equal(expired.status(), 403);
      await route.fulfill({ response: expired });
    }, { times: 1 });
    await p.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    await locked();
    await screenshot(p, 'locked');
    await unlock();
    await navigate(p, '用量');
    await p.locator('.metrics').waitFor();
    let arrived!: () => void, release!: () => void, completed!: () => void;
    const ready = new Promise<void>(resolve => { arrived = resolve; });
    const wait = new Promise<void>(resolve => { release = resolve; });
    const finished = new Promise<void>(resolve => { completed = resolve; });
    await p.route('**/studio/billing?**', async route => {
      const response = await route.fetch({ headers: { ...route.request().headers(), 'sec-fetch-site': 'same-origin' } });
      assert.equal(response.status(), 200);
      assert((await response.text()).includes('甲 · 图像制作'));
      arrived();
      await wait;
      await route.fulfill({ response }).finally(completed);
    }, { times: 1 });
    await button(p, '按项目').click();
    await ready;
    await button(p, '退出工作台').click();
    await locked();
    release();
    await finished;
    await locked();
    await unlock();
    // 服务端会话仍有效，主动刷新也必须丢弃页内身份。
    await p.reload();
    await locked();
    await unlock();
    await navigate(p, '图像', '历史');
    await p.getByPlaceholder('搜索提示词').fill('隔离图库验证');
    const loaded = (selector: string) =>
      p.waitForFunction((selector) => {
        const image = document.querySelector<HTMLImageElement>(selector);
        return image?.src.startsWith('blob:') && image.naturalWidth > 0;
      }, selector);
    await loaded('.gallery .cards button img');
    await p.locator('.gallery .cards button').first().click();
    await loaded('.detailArt img');
    const downloading = p.waitForEvent('download');
    await p.locator('.imageDetails').getByText('下载原图').click();
    assert(!(await (await downloading).failure()));
    await p.keyboard.press('Escape');
    await p.locator('.imageDetails').waitFor({ state: 'detached' });
    const logout = p.waitForResponse(r =>
      r.url() === baseURL + '/studio/access' && r.request().method() === 'DELETE');
    await button(p, '退出工作台').click();
    assert.equal((await logout).status(), 200);
    await locked();
    assert.equal(await p.locator('.app, audio, video').count(), 0);
    assert.equal(modelPosts, 0);
    assert(
      await p.evaluate(() => !/aig[pcs]_/.test(JSON.stringify([localStorage, sessionStorage]))),
    );
    console.log(
      'PASS Chrome isolated desktop, project controls, warnings, refresh, unlock and logout',
    );
  } finally {
    await browser.close();
  }
}
