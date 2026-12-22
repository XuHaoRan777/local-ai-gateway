import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Browser } from 'playwright-core';
import { preset, type Cap, type Job, type Input } from '../../packages/contracts/index.ts';
import { previousImageConfig } from '../fixtures/image-config.ts';
import { navigate } from './navigation.ts';
import { checkView, widths } from './visual.ts';

function capability(
  alias: string,
  source: 'OpenAI' | 'Gemini' | 'Seedream' | 'Qwen Image',
  patch: Partial<Cap> = {},
): Cap {
  const template = preset(source);
  const model = {
    name: source,
    alias,
    primary: false,
    editPrimary: false,
    aspectRatio: template.aspectRatio.map((x) => x.label),
    resolution: template.resolution.map((x) => x.label),
    min: template.min,
    max: template.max,
    defaultCount: template.defaultCount,
    maxReferences: template.refs.max,
    ...patch,
  };
  return {
    ...model,
    defaults: {
      aspectRatio: model.aspectRatio[0],
      resolution: model.resolution[0],
      count: model.defaultCount,
    },
  };
}

// 在隔离网关的真实前端重放目录、长分页和瞬时任务状态，不改动其他用例的数据库。
export async function imageStudio(browser: Browser) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(15000);
  const body = previousImageConfig.request.body;
  const models = [
    capability('writer', 'OpenAI', {
      primary: true,
      resolution: ['自动', 'low', 'medium', 'high'],
      maxReferences: 0,
    }),
    capability('gemini', 'Gemini', { editPrimary: true }),
    capability('seed', 'Seedream'),
    capability('qwen', 'Qwen Image'),
    capability('legacy', 'OpenAI', {
      name: '组合尺寸',
      min: 1,
      max: 1,
      aspectRatio: body.aspectRatio.options.map((o) => o.label),
      resolution: body.resolution.options.map((o) => o.label),
    }),
    capability('large', 'OpenAI', {
      name: '长目录',
      max: 8,
      aspectRatio: Array.from({ length: 40 }, (_, i) => '超长尺寸'.repeat(15) + i),
      resolution: ['1K'],
    }),
    capability('range', 'OpenAI', { name: '范围', min: 2, max: 5, defaultCount: 3 }),
  ];
  const original: Job = {
    jobId: randomUUID(),
    name: '旧作品',
    status: 'succeeded',
    created: new Date().toISOString(),
    params: {
      model: 'writer',
      prompt: '更早的任务',
      aspectRatio: '3:2',
      resolution: 'high',
      count: 1,
      referenceAssetIds: [],
    },
    results: [randomUUID()],
    error: null,
    usage: { total: 0 },
    elapsed: 3,
  };
  const requests: Input[] = [];
  const sample = await (await page.request.get('http://127.0.0.1:19090/image')).body();
  let tasks: Job[] = [original];
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/studio/models', (r) =>
    r.fulfill({ json: { models, helpers: [], catalog: [] } }),
  );
  await page.route('**/studio/jobs?**', (r) => {
    const offset = Number(new URL(r.request().url()).searchParams.get('offset'));
    return r.fulfill({ json: tasks.slice(offset, offset + 100) });
  });
  await page.route('**/studio/jobs/*', (r) => r.fulfill({ json: original }));
  let rejectUpload = true;
  await page.route('**/studio/assets', (r) => {
    if (rejectUpload) {
      rejectUpload = false;
      return r.fulfill({ status: 400, json: { message: '上传未完成' } });
    }
    return r.fulfill({ json: { assetId: randomUUID() } });
  });
  await page.route('**/studio/assets/**', (r) =>
    r.fulfill({ body: sample, contentType: 'image/png' }),
  );
  await page.route('**/studio/images/generations', (r) => {
    const params: Input = r.request().postDataJSON();
    requests.push(params);
    const jobId = randomUUID();
    tasks = [{ ...original, jobId, params, results: [], status: 'queued' }, ...tasks];
    return r.fulfill({ status: 202, json: { jobId } });
  });
  const model = page.getByLabel('生图模型', { exact: true });
  const prompt = page.getByLabel('提示词', { exact: true });
  const generate = page.getByRole('button', { name: '创建生图任务' });
  const shot = (name: string) => page.screenshot({ path: '.local/reports/image-' + name + '.png' });
  const option = (name: string) => page.getByRole('radio', { name, exact: true });
  const textRow = (name: string) => page.getByRole('radiogroup', { name, exact: true });
  const refresh = async () => {
    const updated = page.waitForResponse('**/studio/jobs?offset=0');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await updated;
  };
  try {
    await page.goto('http://127.0.0.1:18787/');
    await model.locator('option[value=gemini]').waitFor({ state: 'attached' });
    await page.getByText('画布待命').waitFor();
    assert.equal(
      await page.locator('.workspace .artButton, .workspace [title=任务记录]').count(),
      0,
    );
    await prompt.fill('一段文字\n'.repeat(15));
    const overflow = page.getByText(/下方还有内容/);
    await prompt.press('Control+Home');
    await overflow.waitFor();
    await prompt.press('Control+End');
    await overflow.waitFor({ state: 'hidden' });
    await prompt.fill('保持草稿');
    assert(await textRow('尺寸').getByRole('radio', { name: '自适应' }).isChecked());
    await option('low').focus();
    await page.keyboard.press('ArrowRight');
    assert(await option('medium').isChecked());
    assert(
      await option('medium').evaluate(
        (el) =>
          el.matches(':focus-visible') &&
          getComputedStyle(el.nextElementSibling!).outlineStyle !== 'none',
      ),
    );
    await option('1:1').check();
    await model.selectOption('gemini');
    assert(await option('1:1').isChecked());
    assert(await textRow('分辨率 / 画质').getByRole('radio', { name: '自适应' }).isChecked());
    await option('2k').check();
    await model.selectOption('seed');
    assert(await option('2k').isChecked());
    assert.equal(await textRow('尺寸').count(), 0);
    await model.selectOption('qwen');
    assert.equal(await page.locator('.parameter').count(), 1);
    await page.locator('.fixed').getByText('固定').waitFor();
    await model.selectOption('range');
    assert(await option('3').isChecked());
    assert.equal(await textRow('数量').getByRole('radio').count(), 4);
    await model.selectOption('large');
    const sizes = page.getByLabel('尺寸', { exact: true });
    await page.getByRole('combobox', { name: '尺寸', exact: true }).waitFor();
    assert.equal(await sizes.locator('option').count(), 40);
    await sizes.press('Space');
    await sizes.locator('option').first().waitFor({ state: 'visible' });
    assert(
      await sizes
        .locator('option')
        .evaluateAll((options) =>
          options.every(
            (el) =>
              el.clientHeight > 0 &&
              el.scrollWidth <= el.clientWidth + 1 &&
              el.scrollHeight <= el.clientHeight + 1,
          ),
        ),
    );
    await shot('long-picker');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    assert.equal(await sizes.inputValue(), models[5].aspectRatio[39]);
    await option('8').check();
    const long = models[5].aspectRatio[39];
    await shot('long');
    for (const width of [1440, 1280, 980, ...widths(720, 850, 1060)]) {
      await page.setViewportSize({ width, height: 720 });
      await checkView(page, '长参数', '.workspace', width > 850 ? '.generate' : '');
      assert.equal(await sizes.inputValue(), long);
      assert(await option('8').isChecked());
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await model.selectOption('legacy');
    await sizes.selectOption('9:16 4K');
    await option('2k').check();
    await shot('legacy');
    await prompt.dispatchEvent('compositionstart');
    await prompt.press('Control+Enter');
    await prompt.dispatchEvent('compositionend');
    assert.equal(requests.length, 0);
    await prompt.press('Control+Enter');
    await page.locator('.jobStatus[data-status=queued]').waitFor();
    assert.equal(requests[0].aspectRatio, '9:16 4K');
    assert.equal(requests[0].resolution, '2k');
    assert.equal(requests[0].count, 1);
    assert.equal(requests[0].model, 'legacy');
    assert.equal(
      await page
        .locator('.canvasMessage .spin')
        .evaluate((el) => getComputedStyle(el).animationName),
      'none',
    );
    for (const status of ['submitting', 'running']) {
      tasks[0].status = status;
      await refresh();
      await page.locator('.jobStatus[data-status=' + status + ']').waitFor();
      await prompt.press('Control+Enter');
      assert(await generate.isDisabled());
    }
    assert.equal(requests.length, 1);
    Object.assign(tasks[0], {
      status: 'succeeded',
      results: [randomUUID()],
      error: '部分结果未能保存',
    });
    await refresh();
    await page.getByText('部分结果未能保存').waitFor();
    await model.selectOption('');
    const preview = page.locator('.previewMeta');
    assert.match(await preview.innerText(), /9:16 4K/);
    await prompt.fill('新草稿');
    await shot('partial-result');
    tasks[0].error = null;
    await refresh();
    for (const width of [1440, 1280, 1061, 1060, 1059, 980]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 });
      await checkView(
        page,
        '完成任务',
        '.workspace',
        '.generate, .previewTools button, .previewTools a',
      );
      assert.equal(
        await page.locator('.artButton img').evaluate((el) => getComputedStyle(el).objectFit),
        'contain',
      );
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const transfer = await page.evaluateHandle(
      (data) => {
        const dt = new DataTransfer();
        dt.items.add(new File([Uint8Array.from(data)], 'sample.png', { type: 'image/png' }));
        return dt;
      },
      [...sample],
    );
    await page.locator('.workspace').dispatchEvent('drop', { dataTransfer: transfer });
    await page.getByText('上传未完成').waitFor();
    assert.equal(await prompt.inputValue(), '新草稿');
    await page.locator('.workspace').dispatchEvent('drop', { dataTransfer: transfer });
    await model
      .locator('option:checked')
      .filter({ hasText: 'Gemini' })
      .waitFor({ state: 'attached' });
    await prompt.evaluate(
      (el, data) =>
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true })),
      transfer,
    );
    await page.getByTitle('参考图 2', { exact: true }).click();
    const prev = await page.locator('dialog img').getAttribute('src');
    const file = page.waitForEvent('filechooser');
    await page.getByText('替换', { exact: true }).click();
    await (await file).setFiles({ name: 'new.png', mimeType: 'image/png', buffer: sample });
    await page.locator('dialog').waitFor({ state: 'hidden' });
    assert.notEqual(
      await page.locator('.refTiles img').last().getAttribute('src'),
      prev?.replace('/content', '/thumb'),
    );
    for (const n of [2, 1]) await page.getByTitle('移除参考图 ' + n).click();
    await model
      .locator('option:checked')
      .filter({ hasText: 'OpenAI' })
      .waitFor({ state: 'attached' });
    for (const alias of ['qwen', 'missing']) {
      await page.evaluate(
        (a) =>
          localStorage.setItem(
            'draft',
            JSON.stringify({ prompt: '新草稿', model: a, resolution: '失效值' }),
          ),
        alias,
      );
      await page.reload();
      await page.getByText('使用默认参数').waitFor();
      assert(await generate.isDisabled());
      await prompt.press('Control+Enter');
      await page.getByText('使用默认参数').click();
      assert(await generate.isEnabled());
    }
    assert.equal(requests.length, 1);
    await page.route(
      '**/studio/models',
      (r) => r.fulfill({ status: 503, json: { message: '目录暂不可用' } }),
      { times: 1 },
    );
    await refresh();
    const offline = page.getByText('连接中断', { exact: true });
    await offline.waitFor();
    await refresh();
    await offline.waitFor({ state: 'hidden' });
    assert.equal(await prompt.inputValue(), '新草稿');
    await noArtwork();
    await pendingDetails();
    assert.deepEqual(errors, []);
    console.log(
      'PASS dynamic image options, raw parameters, IME, upload recovery, task snapshots, paging and empty gallery',
    );
  } finally {
    await page.close();
  }

  // 生成中还没有图可翻，按过方向键不能影响稍后到达的多张结果。
  async function pendingDetails() {
    tasks = [
      {
        ...original,
        jobId: randomUUID(),
        status: 'running',
        results: [],
        params: { ...original.params, count: 2 },
      },
    ];
    await refresh();
    await navigate(page, '图像', '历史');
    await page.getByRole('button', { name: '任务记录' }).click();
    await page.getByTitle('查看任务详情').click();
    const detail = page.getByRole('dialog', { name: '作品详情' });
    await detail.getByText('生成中', { exact: true }).first().waitFor();
    await page.keyboard.press('ArrowRight');
    Object.assign(tasks[0], { status: 'succeeded', results: [randomUUID(), randomUUID()] });
    await refresh();
    await detail.getByText('1 / 2', { exact: true }).waitFor();
    await page.keyboard.press('ArrowRight');
    await detail.getByText('2 / 2', { exact: true }).waitFor();
    tasks[0].results.pop();
    await refresh();
    await detail.getByTitle('下一张').waitFor({ state: 'hidden' });
    await detail.getByText('在工作台打开').click();
    await page.locator('.artButton img').waitFor();
    assert.equal(
      await page.locator('.artButton img').getAttribute('src'),
      '/studio/assets/' + tasks[0].results[0] + '/content',
    );
    assert.equal(requests.length, 1);
  }

  async function noArtwork() {
    tasks = Array.from({ length: 100 }, (_, i) => ({
      ...original,
      jobId: randomUUID(),
      status: i ? 'failed' : 'needs_review',
      results: [],
    }));
    await page.evaluate(() => sessionStorage.removeItem('job'));
    await page.reload();
    await navigate(page, '图像', '历史');
    await page.getByText('没有符合条件的作品').waitFor();
    await page.getByRole('button', { name: '任务记录' }).click();
    const dialog = page.getByRole('dialog', { name: '任务记录' });
    await dialog.getByLabel('筛选状态').selectOption('needs_review');
    await dialog.getByText(/请先核对供应商记录和账单/).waitFor();
    assert.equal(await dialog.getByText('重试', { exact: true }).count(), 0);
    await shot('no-art');
    tasks.push(original);
    await dialog.getByLabel('筛选状态').selectOption('succeeded');
    await dialog.getByText('加载更早记录').click();
    await dialog.getByText('在工作台打开').click();
    await page.locator('.artButton img').waitFor();
    await page.reload();
    await page.locator('.artButton img').waitFor();
    assert.equal(
      await page.locator('.artButton img').getAttribute('src'),
      '/studio/assets/' + original.results[0] + '/content',
    );
    assert.equal(await prompt.inputValue(), '新草稿');
    original.results = [];
    await refresh();
    await page.getByText('画布待命').waitFor();
    assert.equal(await page.evaluate(() => sessionStorage.getItem('job')), null);
    assert.equal(requests.length, 1);
  }
}
