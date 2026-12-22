import { chromium } from 'playwright-core';
import type { Job } from '../../packages/contracts/index.ts';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { navigate } from './navigation.ts';
await mkdir('.local/reports', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
page.setDefaultTimeout(6500);
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
let cancelDelete = false;
page.on('dialog', (d) => (cancelDelete ? d.dismiss() : d.accept()));
const button = (name: string) => page.getByRole('button', { name, exact: true }).first();
const click = async (name: string) => button(name).click();
const title = async (name: string) => page.getByTitle(name, { exact: true }).first().click();
const shot = async (name: string) => {
  await page.screenshot({ path: '.local/reports/' + name + '.png' });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
};
const field = (s: string) => page.getByLabel(s, { exact: true }).first();
const suffix = randomUUID().slice(0, 6);
const alias = 'studio-' + suffix;
try {
  await page.goto('http://127.0.0.1:18787/');
  for (const helper of [false, true]) {
    await navigate(page, helper ? '文本' : '图像', '设置');
    await click(helper ? '新增文本模型' : '新增图像模型');
    await field('配置名称').fill((helper ? '文字助手 ' : '山野 ') + suffix);
    await field(helper ? '上游模型 ID' : '模型快照').fill('fixture');
    await field('API Key').fill(randomUUID());
    const dialog = page.locator('dialog');
    await dialog.getByLabel(helper ? '设为默认' : '文生图默认', { exact: true }).check();
    if (!helper) await dialog.getByLabel('图生图默认', { exact: true }).check();
    await page.locator('dialog summary').click();
    await field('稳定别名').fill(helper ? 'helper-' + suffix : alias);
    if (!helper) await click('HTTP 模板');
    await field('请求地址').fill(
      'http://mock:9090/v1/' + (helper ? 'chat/completions' : 'images/generations'),
    );
    await click('校验并预览');
    await page.getByText(/本地校验通过/).waitFor();
    await click('保存');
    await page.locator('dialog').waitFor({ state: 'hidden' });
  }
  await navigate(page, '图像', '工作台');
  await field('生图模型').selectOption(alias);
  const prompt = field('提示词');
  const savedPrompt = (expected: string) =>
    JSON.parse(localStorage.getItem('draft') ?? '{}').prompt === expected;
  await prompt.fill('保留安全草稿');
  await page.waitForFunction(savedPrompt, '保留安全草稿');
  for (const value of ['image' + 'c'.repeat(64) + '1', 'ticket.' + 'a'.repeat(64), 'aigp_' + 'h'.repeat(43)]) {
    await prompt.fill(value);
    await page.evaluate(() => new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert(await page.evaluate(savedPrompt, '保留安全草稿'));
  }
  await prompt.fill('山雾 ' + suffix);
  await page.waitForFunction(savedPrompt, '山雾 ' + suffix);
  await click('优化提示词');
  await page.getByTitle('撤销').waitFor();
  assert((await field('提示词').inputValue()).includes('清晨'));
  await title('撤销');
  await title('提示词助手');
  await click('获取建议');
  await click('采用建议');
  await title('撤销');
  assert.equal(await field('提示词').inputValue(), '山雾 ' + suffix);
  await page
    .getByRole('radiogroup', { name: '数量' })
    .getByRole('radio', { name: '2', exact: true })
    .check();
  await field('提示词').press('Control+Enter');
  const result = page.locator('.artButton img');
  await page
    .getByText('山野 ' + suffix, { exact: true })
    .and(page.locator('.previewMeta span'))
    .waitFor();
  await click('查看第 2 张生成结果');
  await page.getByText('2/2', { exact: true }).waitFor();
  await shot('desktop');
  await click('放大查看生成结果');
  await title('下一张');
  await title('放大');
  await title('适应窗口');
  await title('关闭');
  const first = await result.getAttribute('src');
  assert.equal(await page.locator('.workspace .record, .workspace [title=任务记录]').count(), 0);
  async function generate() {
    // Wait for this task's own result, even if other images are already on the canvas.
    const prompt = await field('提示词').inputValue();
    const finished = page.waitForResponse(async (r) => {
      if (!r.ok() || !r.url().endsWith('/studio/jobs?offset=0')) return false;
      const jobs: Job[] = await r.json();
      return jobs.some((j) => j.params.prompt === prompt && j.status === 'succeeded');
    });
    await click('创建生图任务');
    const jobs: Job[] = await (await finished).json();
    const job = jobs.find((j) => j.params.prompt === prompt)!;
    await page.waitForFunction(
      (url) => document.querySelector('.artButton img')?.getAttribute('src') === url,
      '/studio/assets/' + job.results[0] + '/content',
    );
  }
  const dl = page.waitForEvent('download');
  await title('下载原图');
  assert(!(await (await dl).failure()));
  await title('用作参考图');
  await title('参考图 1');
  await page.locator('dialog img').waitFor();
  await title('关闭');
  await field('提示词').fill('第二次 ' + suffix);
  await page
    .getByRole('radiogroup', { name: '数量' })
    .getByRole('radio', { name: '1', exact: true })
    .check();
  await field('生图模型').selectOption({ index: 0 });
  await field('生图模型').selectOption(alias);
  assert.equal(await page.locator('.refTiles img').count(), 1);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('.generate:enabled').waitFor();
  await generate();
  await navigate(page, '图像', '历史');
  await title('任务记录');
  const task = (text: string) => page.locator('dialog .record').filter({ hasText: text }).first();
  const before = await page.evaluate(() => sessionStorage.getItem('job'));
  await task('山雾 ' + suffix)
    .getByTitle('查看任务详情')
    .click();
  await page
    .locator('dialog .imageDetails')
    .getByText('山雾 ' + suffix, { exact: true })
    .waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.imageDetails').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => sessionStorage.getItem('job')), before);
  assert(
    await task('山雾 ' + suffix)
      .getByTitle('查看任务详情')
      .evaluate((el) => document.activeElement === el),
  );
  await task('山雾 ' + suffix)
    .getByText('在工作台打开')
    .click();
  await button('查看第 2 张生成结果').waitFor();
  assert.equal(await result.getAttribute('src'), first);
  await shot('compact');
  const jobResponse = page.waitForResponse('**/studio/jobs?offset=0');
  await page.reload();
  const snapshot: Job[] = await (await jobResponse).json();
  await button('查看第 2 张生成结果').waitFor();
  assert.equal(await field('提示词').inputValue(), '第二次 ' + suffix);
  await navigate(page, '图像', '历史');
  await title('任务记录');
  await page.locator('dialog select').selectOption('needs_review');
  await page.locator('dialog .record').first().waitFor();
  await title('关闭');
  await page.getByRole('heading', { name: '图像历史' }).waitFor();
  await shot('gallery');
  await navigate(page, '图像', '工作台');
  await navigate(page, '图像', '历史');
  await title('任务记录');
  assert.equal(await page.locator('dialog select').inputValue(), 'needs_review');
  await title('关闭');
  await navigate(page, '图像', '工作台');
  assert.equal(await field('提示词').inputValue(), '第二次 ' + suffix);
  await page
    .locator('main.workspace input[type=file]')
    .first()
    .setInputFiles({
      name: 'second.png',
      mimeType: 'image/png',
      buffer: Buffer.from(await (await fetch('http://127.0.0.1:19090/image')).arrayBuffer()),
    });
  await title('参考图 2');
  await click('前移');
  await title('关闭');
  await field('提示词').fill('双参考图 ' + suffix);
  // Starting from an older selection, the most recent unrelated job must never flash on screen.
  const unrelated = snapshot.find((job) => job.params.prompt === '第二次 ' + suffix)!;
  const changes = await page.evaluateHandle(() => {
    const seen = new Set<string>();
    const observer = new MutationObserver(() => {
      const url = document.querySelector('.artButton img')?.getAttribute('src');
      if (url) seen.add(url);
    });
    observer.observe(document.querySelector('.workspace')!, {
      subtree: true,
      childList: true,
      attributeFilter: ['src'],
    });
    return { seen, observer };
  });
  await generate();
  const previews = await changes.evaluate(({ seen, observer }) => {
    observer.disconnect();
    return [...seen];
  });
  await changes.dispose();
  assert(!previews.includes('/studio/assets/' + unrelated.results[0] + '/content'));
  const current = await result.getAttribute('src');
  assert(current && previews.includes(current));
  const editorState = () =>
    page.evaluate(() => [sessionStorage.getItem('job'), localStorage.getItem('draft')]);
  const savedDraft = await editorState();
  await navigate(page, '图像', '历史');
  const gallery = page.locator('.gallery');
  const search = page.getByPlaceholder('搜索提示词');
  const cards = gallery.locator('.cards button');
  const detail = page.locator('dialog[open]:has(.imageDetails)');
  const viewer = page.locator('dialog[open]:has(.fullArt)');
  const original = viewer.locator('.fullArt img');
  const preview = detail.locator('.detailArt img');
  await field('筛选模型').selectOption(alias);
  await search.fill('山雾 ' + suffix);
  assert.equal(await cards.count(), 2);
  const secondThumb = await cards.nth(1).locator('img').getAttribute('src');
  await cards.nth(1).click();
  await detail.getByRole('heading', { name: '作品详情' }).waitFor();
  assert.equal(await preview.getAttribute('src'), secondThumb?.replace('/thumb', '/content'));
  assert.equal(await page.locator('.workspace').count(), 0);
  assert.deepEqual(await detail.locator('.recordUsage dd').allTextContents(), ['12', '0', '—']);
  assert.equal(await detail.locator('.prose').innerText(), '山雾 ' + suffix);
  await detail.getByText('文生图', { exact: true }).waitFor();
  await detail.getByText('2 张', { exact: true }).waitFor();
  await detail.getByText('768 × 480 px').waitFor();
  await title('上一张');
  assert.equal(await preview.getAttribute('src'), first);
  await title('下一张');
  assert.equal(await preview.getAttribute('src'), secondThumb?.replace('/thumb', '/content'));
  const artwork = page.waitForEvent('download');
  await detail.getByText('下载原图').click();
  assert(!(await (await artwork).failure()));
  await page.keyboard.press('Escape');
  await detail.waitFor({ state: 'hidden' });
  assert.equal(await search.inputValue(), '山雾 ' + suffix);
  assert.equal(await field('筛选模型').inputValue(), alias);
  await search.fill('第二次 ' + suffix);
  await cards.first().click();
  await detail.getByText('参考图生成', { exact: true }).waitFor();
  await detail.getByText(alias, { exact: true }).waitFor();
  await detail.getByText('768 × 480 px').waitFor();
  assert(await detail.getByText('删除作品').isVisible());
  assert(await detail.getByText('复用参数').isVisible());
  const deletes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'DELETE') deletes.push(r.url());
  });
  cancelDelete = true;
  await detail.getByText('删除作品').click();
  cancelDelete = false;
  assert(await detail.isVisible());
  assert.deepEqual(deletes, []);
  assert(
    await detail.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
    ),
  );
  await shot('image-history-detail');
  const selected = await preview.getAttribute('src');
  await title('查看参考图 1');
  assert.equal(await detail.getByText('删除作品').count(), 0);
  assert.equal(await detail.getByText('复用参数').count(), 0);
  assert.equal(await preview.getAttribute('src'), first);
  await preview.click();
  await original.waitFor();
  assert.equal(await original.getAttribute('src'), first);
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'hidden' });
  await click('返回作品');
  assert.equal(await preview.getAttribute('src'), selected);
  await title('关闭');
  assert.equal(await search.inputValue(), '第二次 ' + suffix);
  await search.fill(suffix);
  assert.equal(await cards.count(), 4);
  await cards.first().click();
  await detail.getByText('1 / 4').waitFor();
  await title('下一张');
  assert.equal(await preview.getAttribute('src'), selected);
  await detail.getByText('第二次 ' + suffix, { exact: true }).waitFor();
  await preview.click();
  await original.waitFor();
  assert.equal(await original.getAttribute('src'), selected);
  const fit = (await original.boundingBox())!;
  await original.hover();
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(
    (width) => document.querySelector('.fullArt img')!.getBoundingClientRect().width > width,
    fit.width,
  );
  const zoomed = (await original.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(zoomed.x + zoomed.width / 2 + 86, zoomed.y + zoomed.height / 2 + 34, {
    steps: 5,
  });
  await page.mouse.up();
  await page.waitForFunction(
    (start) => document.querySelector('.fullArt img')!.getBoundingClientRect().x > start + 70,
    zoomed.x,
  );
  await shot('history-zoom');
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(
    (width) => document.querySelector('.fullArt img')!.getBoundingClientRect().width < width,
    zoomed.width,
  );
  await page.keyboard.press('ArrowRight');
  await viewer.getByText('3 / 4').waitFor();
  assert.equal(await original.getAttribute('src'), first);
  assert.equal(await viewer.getByTitle('原始大小').innerText(), '适应');
  assert.equal(await original.evaluate((img) => img.style.transform), 'translate(0px, 0px)');
  await viewer.getByTitle('下一张').click();
  assert.equal(await original.getAttribute('src'), secondThumb?.replace('/thumb', '/content'));
  await page.keyboard.press('ArrowRight');
  await viewer.getByText('1 / 4').waitFor();
  assert.equal(await original.getAttribute('src'), current);
  await page.keyboard.press('ArrowLeft');
  await viewer.getByText('4 / 4').waitFor();
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'hidden' });
  assert(await detail.locator('.detailArt button').evaluate((el) => document.activeElement === el));
  await detail.getByText('山雾 ' + suffix, { exact: true }).waitFor();
  assert.equal(await preview.getAttribute('src'), secondThumb?.replace('/thumb', '/content'));
  await page.keyboard.press('ArrowRight');
  await detail.getByText('双参考图 ' + suffix, { exact: true }).waitFor();
  await title('关闭');
  assert.equal(await search.inputValue(), suffix);
  assert.deepEqual(await editorState(), savedDraft);
  await navigate(page, '图像', '工作台');
  assert.equal(await result.getAttribute('src'), current);
  assert.equal(await field('提示词').inputValue(), '双参考图 ' + suffix);
  await navigate(page, '图像', '历史');
  await title('任务记录');
  await page.locator('dialog select').selectOption('');
  await task('第二次 ' + suffix)
    .getByText('在工作台打开')
    .click();
  await title('作品详情');
  await shot('workspace-image-detail');
  await click('复用参数');
  await title('作品详情');
  const [deleted] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().includes('/assets/')),
    detail.getByText('删除作品').click(),
  ]);
  assert.equal(deleted.status(), 200);
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await page.getByText('画布待命').waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('job')), null);
  assert.equal(deletes.length, 1);
  await navigate(page, '图像', '历史');
  await title('任务记录');
  await page.locator('dialog select').selectOption('needs_review');
  await page.locator('dialog .record').first().getByText('在工作台打开').click();
  await page
    .locator('.previewFrame')
    .getByText(/请先核对供应商记录和账单/)
    .waitFor();
  assert.equal(await button('重试').count(), 0);
  await navigate(page, '图像', '历史');
  await title('任务记录');
  await page.locator('dialog select').selectOption('failed');
  await task('reject').getByText('在工作台打开').click();
  const retried = page.waitForResponse('**/studio/images/generations');
  await click('重试');
  const retry = await retried;
  assert.equal(retry.status(), 202);
  assert.deepEqual(
    retry.request().postDataJSON(),
    snapshot.find((j) => j.params.prompt === 'reject' && j.status === 'failed')!.params,
  );
  assert.equal(await field('提示词').inputValue(), '第二次 ' + suffix);
  await navigate(page, '文本', '设置');
  await click('新增文本模型');
  await shot('text-form');
  await title('关闭');
  // Exercise old task snapshots without creating another image or altering a stored job.
  const longPrompt = '优化后 ' + suffix + '\n' + '细节'.repeat(3200);
  const job = snapshot.find((item) => item.params.prompt === '山雾 ' + suffix);
  assert(job);
  job.params.prompt = longPrompt;
  job.usage = { input: 7, output: 4, images: 2 };
  await page.route('**/studio/jobs?**', (route) => route.fulfill({ json: [job] }));
  await page.reload();
  await navigate(page, '图像', '历史');
  await search.fill('优化后 ' + suffix);
  await cards.first().click();
  await preview.waitFor();
  assert.equal(await detail.locator('.prose').first().textContent(), longPrompt);
  assert.deepEqual(await detail.locator('.recordUsage dd').allTextContents(), ['11', '7', '4']);
  await detail.getByText('原始提示词').click();
  await detail.getByText('山雾 ' + suffix, { exact: true }).waitFor();
  await detail.getByText('上报图片数').scrollIntoViewIfNeeded();
  assert(
    await detail
      .locator('.detailInfo')
      .evaluate((el) => el.scrollTop > 0 && el.scrollWidth <= el.clientWidth),
  );
  assert(
    await preview.evaluate(
      (el) => el.getBoundingClientRect().top > 0 && el.getBoundingClientRect().bottom < innerHeight,
    ),
  );
  await title('关闭');

  // A single filtered match on page one, a failed page, a full page without results, then an older hit.
  const empty = Array.from({ length: 200 }, () => ({ ...job, jobId: randomUUID(), results: [] }));
  const older = {
    ...job,
    results: [job.results[1]],
    params: { ...job.params, prompt: '跨页 较早' },
  };
  const recent = {
    ...job,
    jobId: randomUUID(),
    results: [job.results[0]],
    params: { ...job.params, prompt: '跨页 最新' },
  };
  let failOnce = true;
  await page.route('**/studio/jobs?**', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset'));
    if (offset === 100 && failOnce) {
      failOnce = false;
      return route.fulfill({ status: 503, json: { message: '暂时无法读取' } });
    }
    const jobs =
      offset === 0 ? [recent, ...empty.slice(1, 100)] : offset === 100 ? empty.slice(100) : [older];
    return route.fulfill({ json: jobs });
  });
  await page.reload();
  await navigate(page, '图像', '历史');
  await search.fill('跨页');
  await cards.first().click();
  await detail.getByText('1 / 1+').waitFor();
  await title('下一张');
  await detail.getByText('加载失败，请重试').waitFor();
  await preview.click();
  await viewer.getByTitle('下一张').click();
  await viewer.getByText('2 / 2').waitFor();
  assert.equal(await original.getAttribute('src'), secondThumb?.replace('/thumb', '/content'));
  await viewer.getByTitle('关闭').click();
  await detail.getByText('跨页 较早', { exact: true }).waitFor();
  await title('上一张');
  await detail.getByText('跨页 最新', { exact: true }).waitFor();
  await title('关闭');
  assert.equal(await cards.count(), 2);
  assert.deepEqual(errors, []);
  console.log(
    'PASS Chrome desktop, compact, configuration, prompt optimization and undo, assistant, generation, gallery, delete, explicit retry and no retry for uncertain jobs',
  );
} catch (e) {
  console.error(errors, await page.locator('dialog strong').allInnerTexts());
  throw e;
} finally {
  await browser.close();
}
