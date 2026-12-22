import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium, type Page } from 'playwright-core';
import { code, bearer, send, path } from '../integration/project-fixture.ts';
import { baseURL } from '../integration/public-helpers.ts';
import { navigate } from './navigation.ts';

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
    await button(p, '启用项目隔离').click();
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
    const first = p.locator('.projectRow').filter({ hasText: /甲 · 图像制作|丙 · 编辑/ });
    await first.getByText('改名').click();
    await p.getByLabel('项目名称').fill('丙 · 编辑');
    await button(p, '保存名称').click();
    await p.getByText('丙 · 编辑').waitFor();
    await confirm(p, '停用');
    await first.getByText('令牌暂停').waitFor();
    await send('/v1/usage', 403, clients[0]);
    await send('/v1/usage', 200, clients[1]);
    await screenshot(p, 'pair');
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
    await p.reload();
    await p.getByRole('heading', { name: '解锁工作台' }).waitFor();
    assert.equal(await p.locator('.app').count(), 0);
    await screenshot(p, 'locked');
    await p.locator('.pairForm input').fill(code('unlock'));
    await button(p, '解锁工作台').click();
    await button(p, '退出工作台').waitFor();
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
    await button(p, '退出工作台').click();
    await p.getByRole('heading', { name: '解锁工作台' }).waitFor();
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
