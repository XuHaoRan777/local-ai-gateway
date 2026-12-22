import { checkCapabilityTests } from './capability-tests.ts';
import { checkVoicePicker } from './voices.ts';
import { checkSettingsTranscription } from './transcription-check.ts';
import { checkCancellations, checkDraftSafety, checkTextTrial } from './settings-checks.ts';
import { checkView, widths } from './visual.ts';
import { chromium, type Request, type Dialog } from 'playwright-core';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { asyncImageDocument, previousImageConfig } from '../fixtures/image-config.ts';
import { navigate } from './navigation.ts';
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--no-proxy-server',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--mute-audio',
  ],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
const errors: string[] = [];
page.setDefaultTimeout(7000);
page.on('pageerror', (e) => errors.push(e.message));
page.on('response', (r) => {
  if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname);
});
page.on('console', (e) => {
  if (e.type() === 'error')
    errors.push((e.location().url || '').split('?')[0].slice(0, 76) + ' ' + e.text().slice(0, 300));
});
const accept = (d: Dialog) => d.accept();
page.on('dialog', accept);
const btn = (name: string) => page.getByRole('button', { name, exact: true }).first();
const click = (name: string) => btn(name).click();
const label = (s: string) => page.getByLabel(s, { exact: true }).first();
const shot = async (name: string) => {
  await page.screenshot({ path: '.local/reports/' + name + '.png' });
  assert(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        Array.from(document.querySelectorAll('nav button')).every(
          (b) => b.getBoundingClientRect().right <= innerWidth,
        ),
    ),
  );
};
const uid = randomUUID().slice(0, 7);
try {
  const [access] = await Promise.all([
    page.waitForResponse('**/studio/access'),
    page.goto('http://127.0.0.1:18787/'),
  ]);
  assert.equal(access.status(), 200);
  assert.equal((await access.json()).isolated, false);
  await navigate(page, '图像', '设置');
  await click('新增图像模型');
  const imageName = '旧配置 ' + uid;
  await click('粘贴配置');
  await label('旧版 HTTP 配置').fill(JSON.stringify(previousImageConfig));
  await click('载入配置');
  assert.equal(await label('模型快照').inputValue(), 'gpt-image-2.5-flare');
  await label('配置名称').fill(imageName);
  await shot('image-setup');
  for (const width of widths(620, 850)) {
    await page.setViewportSize({ width, height: 720 });
    await checkView(page, '基础配置', 'dialog[open]', 'footer .primary');
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('dialog summary').click();
  await label('稳定别名').fill('legacy-' + uid);
  await click('HTTP 模板');
  assert.equal(await label('请求地址').inputValue(), previousImageConfig.request.url);
  await label('请求地址').fill('http://mock:9090/v1/images/generations');
  assert.equal(await label('请求头值 1').inputValue(), 'Bearer {{apiKey}}');
  await page.locator('dialog summary').filter({ hasText: '请求体参数' }).click();
  assert.equal(await label('分辨率路径').inputValue(), 'quality');
  assert.equal(await label('参数值 1').inputValue(), 'png');
  await shot('image-parameters');
  const mapping = { generate: { background: 'bg', combinations: [{ background: 'auto' }] } };
  await page.locator('dialog summary').filter({ hasText: '输出映射' }).click();
  await label('原生输出组合 JSON').fill(JSON.stringify(mapping));
  await label('原生输出组合 JSON').evaluate(el => el.scrollIntoView({ block: 'center' }));
  await shot('image-output');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('mobile-image-setup');
  assert(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth));
  await page.setViewportSize({ width: 1280, height: 720 });
  await click('基础配置');
  const imageKey = randomUUID();
  await label('API Key').fill(imageKey);
  await click('校验并预览');
  const plan = await page.locator('#preview').innerText();
  assert(!plan.includes(imageKey));
  assert.equal(JSON.parse(plan)[1].body.bg, 'auto');
  assert.deepEqual(JSON.parse(plan)[0].body, {
    n: 1,
    quality: 'auto',
    output_format: 'png',
    model: 'gpt-image-2.5-flare',
    prompt: '[示例提示词]',
  });
  await click('保存');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  const card = page.getByRole('row').filter({ hasText: imageName });
  const table = page.getByRole('table', { name: '图像模型配置' });
  await table.getByRole('columnheader', { name: '操作' }).waitFor();
  assert(await card.getByRole('button', { name: '设为图生图默认' }).isDisabled());
  await card.getByRole('button', { name: '设为文生图默认' }).click();
  await card.getByRole('button', { name: '文生图默认', exact: true }).waitFor();
  const editor = table.getByRole('row').filter({ hasText: '山野 ' });
  await editor.getByRole('button', { name: '图生图默认', exact: true }).waitFor();
  await page.setViewportSize({ width: 1061, height: 720 });
  assert(await table.evaluate((el) => el.clientWidth <= el.parentElement!.clientWidth));
  await checkView(page, '图像设置', '.modelSettings', '.pageHead .primary');
  await shot('image-models-1061');
  await navigate(page, '图像', '工作台');
  const automatic = label('生图模型').locator('option:checked');
  await automatic.filter({ hasText: imageName }).waitFor({ state: 'attached' });
  const sample = await (await page.request.get('http://127.0.0.1:19090/image')).body();
  await page
    .locator('main.workspace input[type=file]')
    .setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: sample });
  await automatic.filter({ hasText: '山野 ' }).waitFor({ state: 'attached' });
  await label('生图模型').selectOption('legacy-' + uid);
  await page.getByText(/当前模型最多支持 0 张参考图/).waitFor();
  await page.getByTitle('移除参考图 1', { exact: true }).click();
  assert.equal(await label('生图模型').inputValue(), 'legacy-' + uid);
  await label('生图模型').selectOption('');
  await automatic.filter({ hasText: imageName }).waitFor({ state: 'attached' });
  await navigate(page, '图像', '设置');
  await editor.getByRole('switch', { checked: true }).click();
  await page.getByText(/图生图接口暂无可用模型/).waitFor();
  await navigate(page, '图像', '工作台');
  await page
    .locator('main.workspace input[type=file]')
    .setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: sample });
  await page.getByText(/暂无可用的图生图默认模型/).waitFor();
  await page.getByTitle('移除参考图 1', { exact: true }).click();
  await navigate(page, '图像', '设置');
  await editor.getByRole('switch', { checked: false }).click();
  await editor.getByRole('switch', { checked: true }).waitFor();
  await page.setViewportSize({ width: 1280, height: 720 });
  await card.getByTitle('编辑', { exact: true }).click();
  assert.equal(await label('API Key').inputValue(), '');
  assert.match((await label('API Key').getAttribute('placeholder'))!, /留空保留原密钥/);
  await label('配置名称').fill(imageName + ' 新');
  await page.locator('dialog summary').click();
  assert(await label('稳定别名').isDisabled());
  await label('超时（秒）').fill('415');
  await label('并发上限').fill('3');
  await click('HTTP 模板');
  assert.equal(await label('请求地址').inputValue(), 'http://mock:9090/v1/images/generations');
  await page.locator('dialog summary').filter({ hasText: '输出映射' }).click();
  assert.deepEqual(JSON.parse(await label('原生输出组合 JSON').inputValue()), mapping);
  await label('请求地址').fill('https://new.invalid/other');
  await page.getByText(/原密钥发送到 https:\/\/new.invalid/).waitFor();
  await label('请求地址').fill('http://mock:9090/v1/images/generations');
  assert.equal(await page.getByText(/原密钥发送到/).count(), 0);
  await click('保存');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await card.getByText(imageName + ' 新', { exact: true }).waitFor();
  await card.getByTitle('编辑', { exact: true }).click();
  await page.locator('dialog summary').click();
  assert.equal(await label('超时（秒）').inputValue(), '415');
  assert.equal(await label('并发上限').inputValue(), '3');
  assert.equal(await label('认证方式').count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('model-advanced-mobile');
  assert(await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth));
  await page.getByTitle('关闭', { exact: true }).click();
  await page.locator('.modelSettings').evaluate((d) => d.scrollTo(0, 0));
  await shot('models-mobile');
  await page.setViewportSize({ width: 1280, height: 720 });
  await shot('models');
  for (const on of [false, true]) {
    await card.getByRole('switch').click();
    await card.locator('[aria-checked="' + on + '"]').waitFor();
    assert.equal(await card.getByTitle('测连通').isVisible(), true);
    assert.equal(await card.getByRole('button', { name: '测试生图' }).isEnabled(), on);
  }
  await card.getByTitle('复制非敏感配置').click();
  assert.equal(await label('API Key').inputValue(), '');
  assert(!(await page.locator('dialog').getByLabel('文生图默认').isChecked()));
  assert(!(await page.locator('dialog').getByLabel('图生图默认').isChecked()));
  assert(!(await label('启用配置').isChecked()));
  await click('保存');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  const copy = page.getByRole('row').filter({ hasText: imageName + ' 新 副本' });
  await copy.getByTitle('编辑', { exact: true }).click();
  assert.equal(await label('清除已保存的密钥').count(), 0);
  await page.getByTitle('关闭', { exact: true }).click();
  await copy.getByTitle('删除', { exact: true }).click();
  await copy.waitFor({ state: 'detached' });
  await click('新增图像模型');
  await label('配置名称').fill('自动草稿 ' + uid);
  await label('模型快照').fill('sample-' + uid);
  const enteredKey = randomUUID();
  const changedKey = randomUUID();
  await label('API Key').fill(changedKey);
  await label('API Key').blur();
  await label('API Key').fill(enteredKey);
  await click('AI 配置');
  const draftCalls: string[] = [];
  const trackDraft = (request: Request) => {
    const path = new URL(request.url()).pathname;
    if (
      request.method() === 'POST' &&
      /^\/studio\/(assist|image-models(?:\/document)?)$/.test(path)
    )
      draftCalls.push(path);
  };
  page.on('request', trackDraft);
  await label('文档网址').fill('http://mock:9090/docs/image?' + enteredKey);
  await click('从网址生成');
  await page.getByText('请先移除网址中的 API Key').waitFor();
  assert.deepEqual(draftCalls, []);
  await label('文档网址').fill('http://mock:9090/docs/image');
  await label('接口文档').fill(
    'POST /v1/images/generations\nAuthorization: Bearer ' +
      enteredKey +
      '\nX-Custom: ' +
      changedKey +
      '\n示例图片 https://example.invalid/img?signature=private-example',
  );
  const sent = page.waitForRequest((r) => r.url().endsWith('/studio/assist'));
  await click('从粘贴内容生成');
  const submittedText = (await sent).postDataJSON().text;
  assert(!submittedText.includes(enteredKey));
  assert(!submittedText.includes(changedKey));
  assert(submittedText.includes('X-Custom: {{apiKey}}'));
  assert(submittedText.includes('Bearer {{apiKey}}'));
  await label('请求地址').waitFor();
  assert.deepEqual(draftCalls, ['/studio/assist']);
  await click('AI 配置');
  await label('文档网址').fill(
    'http://mock:9090/docs/image?leaf=' + enteredKey.replaceAll('-', '%2D'),
  );
  await click('从网址生成');
  await page.getByText('请先移除网址中的 API Key').waitFor();
  assert.deepEqual(draftCalls, ['/studio/assist']);
  page.off('request', trackDraft);
  await click('识别结果');
  assert.equal(await label('请求地址').inputValue(), '/v1/images/generations');
  assert.equal(await label('API Key').inputValue(), enteredKey);
  await page.locator('dialog').getByLabel('交付方式').selectOption('poll');
  assert.equal(await label('成功状态').inputValue(), '');
  assert.equal(await label('轮询路径').inputValue(), '');
  await page.locator('dialog').getByLabel('交付方式').selectOption('sync');
  assert(await btn('校验并预览').isDisabled());
  await label('请求地址').fill('http://mock:9090/v1/images/generations');
  assert(await btn('确认保存草稿').isDisabled());
  await click('校验并预览');
  await page.locator('#preview').waitFor();
  await click('AI 配置');
  await click('识别结果');
  assert(await btn('确认保存草稿').isEnabled());
  await click('确认保存草稿');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  const generated = page.getByRole('row').filter({ hasText: '自动草稿 ' + uid });
  await generated.locator('[aria-checked="false"]').waitFor();
  await generated.getByTitle('删除', { exact: true }).click();
  await generated.waitFor({ state: 'detached' });
  await click('从文档添加');
  assert(await page.locator('dialog[open]').getByLabel('识别模型').isVisible());
  await label('接口文档').fill('PARTIAL_DRAFT');
  await click('从粘贴内容生成');
  await page.getByText(/已忽略无效的可选错误路径/).waitFor();
  assert.equal(await label('请求地址').inputValue(), '/v1/images/generations');
  assert.equal(await label('任务 ID 路径').inputValue(), 'task.id');
  assert(await btn('确认保存草稿').isDisabled());
  await shot('image-partial');
  await page.locator('dialog').getByLabel('交付方式').selectOption('sync');
  await page.locator('dialog').getByLabel('交付方式').selectOption('poll');
  assert.equal(await label('任务 ID 路径').inputValue(), 'task.id');
  assert.equal(await label('轮询路径').inputValue(), '');
  await click('完整请求地址');
  assert(await label('请求地址').evaluate((el) => el === document.activeElement));
  await label('请求地址').fill('http://mock:9090/v1/images/generations');
  await label('模型 ID').fill('manual-model');
  await click('图片路径');
  await label('图片路径').fill('output[].url');
  assert(await btn('校验并预览').isDisabled());
  await click('参考图传输方式');
  await page.locator('dialog').getByLabel('参考图传输方式').selectOption('multipart');
  assert.equal(await label('编辑路径').inputValue(), '/v1/images/edits');
  assert.equal(await label('参考图路径或文件字段').inputValue(), 'source');
  assert.equal(await label('参考图上限').inputValue(), '2');
  await click('带任务号的轮询路径');
  await label('轮询路径').fill('/tasks/{{taskId}}');
  await click('校验并预览');
  const repaired = JSON.parse(await page.locator('#preview').innerText());
  assert.equal(repaired[0].body.model, 'manual-model');
  assert.equal(repaired[1].url, 'http://mock:9090/v1/images/edits');
  assert.equal(repaired[1].files[0].key, 'source');
  assert.equal(repaired[2].url, 'http://mock:9090/tasks/TASK_ID');
  assert(await btn('确认保存草稿').isEnabled());
  await click('AI 配置');
  await label('接口文档').fill('INVALID_IMAGE_CONFIG');
  await click('从粘贴内容生成');
  await page.getByText(/没有识别到可用的配置/).waitFor();
  const expectedDraftError = errors.findIndex(
    (s) => s.includes('/studio/assist') && s.includes('400'),
  );
  if (expectedDraftError >= 0) errors.splice(expectedDraftError, 1);
  await click('识别结果');
  assert.equal(await label('模型 ID').inputValue(), 'manual-model');
  assert.equal(await page.locator('dialog').getByLabel('图片路径').inputValue(), 'output[].url');
  assert(await btn('确认保存草稿').isEnabled());
  await label('配置名称').fill('仅修改');
  assert(await btn('确认保存草稿').isDisabled());
  await page.getByTitle('关闭', { exact: true }).click();
  await click('新增图像模型');
  await click('AI 配置');
  await label('接口文档').fill(asyncImageDocument);
  await click('从粘贴内容生成');
  await page.getByText(/接口可接收公网图片链接/).waitFor();
  assert.equal(await label('请求地址').inputValue(), 'http://mock:9090/v1/images/generations');
  assert.equal(await label('轮询路径').inputValue(), '/v1/tasks/{{taskId}}');
  assert.equal(
    await page.locator('dialog').getByLabel('图片路径').inputValue(),
    'result_data[].url',
  );
  assert.equal(await page.locator('dialog').getByLabel('参考图传输方式').inputValue(), 'none');
  await shot('image-document-async');
  await click('校验并预览');
  const asyncPlans = JSON.parse(await page.locator('#preview').innerText());
  assert.deepEqual(
    asyncPlans.map((plan: { method: string }) => plan.method),
    ['POST', 'GET'],
  );
  assert.equal(asyncPlans[0].body.model, 'gpt-image-2');
  assert(!('image_urls' in asyncPlans[0].body));
  assert.equal(asyncPlans[1].url, 'http://mock:9090/v1/tasks/TASK_ID');
  await click('AI 配置');
  await label('接口文档').fill(asyncImageDocument + '\nLOCAL_INLINE_SAMPLE');
  await click('从粘贴内容生成');
  await page.getByText(/本地参考图将以 Data URL/).waitFor();
  assert.equal(await page.locator('dialog').getByLabel('参考图传输方式').inputValue(), 'inline');
  assert.equal(await label('参考图上限').inputValue(), '8');
  await shot('image-document-inline');
  await click('校验并预览');
  const inlinePlans = JSON.parse(await page.locator('#preview').innerText());
  assert.deepEqual(
    inlinePlans.map((p: { method: string }) => p.method),
    ['POST', 'POST', 'GET'],
  );
  assert(!('image_urls' in inlinePlans[0].body));
  assert.deepEqual(inlinePlans[1].body.image_urls, ['data:image/png;base64,[图片]']);
  assert.equal(inlinePlans[2].url, asyncPlans[1].url);
  await page.getByTitle('关闭', { exact: true }).click();
  await click('新增图像模型');
  await label('模型快照').fill('old-image');
  const previousKey = 'sample-for-test-only';
  await label('API Key').fill(previousKey);
  await click('AI 配置');
  draftCalls.length = 0;
  page.on('request', trackDraft);
  const pasted = '另一份接口文档，留在输入框中\nX-Custom: ' + previousKey;
  await label('接口文档').fill(pasted);
  await label('文档网址').fill('http://mock:9090/docs/empty');
  const emptyDoc = page.waitForResponse('**/studio/image-models/document');
  await click('从网址生成');
  assert.equal((await emptyDoc).status(), 400);
  await page.getByText(/未读到正文/).waitFor();
  assert.deepEqual(draftCalls, ['/studio/image-models/document']);
  assert.equal(await label('接口文档').inputValue(), pasted);
  // Chrome 会为上面预期的 400 记录一条资源加载错误。
  const expected = errors.findIndex(
    (s) => s.includes('/studio/image-models/document') && s.includes('400'),
  );
  if (expected >= 0) errors.splice(expected, 1);
  draftCalls.length = 0;
  await label('文档网址').fill(
    'http://mock:9090/docs/image?leaf=c%3A1793871933171&title=Image API#response',
  );
  await shot('image-document');
  const onlineDraft = page.waitForRequest('**/studio/assist');
  await click('从网址生成');
  const onlineText = (await onlineDraft).postDataJSON().text;
  assert.match(onlineText, /DOCS_IMAGE_EXAMPLE/);
  assert(!onlineText.includes('另一份接口文档'));
  assert(!onlineText.includes(previousKey));
  await label('请求地址').waitFor();
  assert.equal(await label('请求地址').inputValue(), 'http://mock:9090/v1/images/generations');
  assert.equal(await page.locator('dialog').getByLabel('请求方法').inputValue(), 'POST');
  await click('AI 配置');
  assert.equal(await label('接口文档').inputValue(), pasted);
  const pastedAgain = page.waitForRequest('**/studio/assist');
  await click('从粘贴内容生成');
  const resubmitted = (await pastedAgain).postDataJSON().text;
  assert.equal(resubmitted, pasted.replace(previousKey, '{{apiKey}}'));
  await label('请求地址').waitFor();
  assert.deepEqual(draftCalls, [
    '/studio/image-models/document',
    '/studio/assist',
    '/studio/assist',
  ]);
  await click('AI 配置');
  draftCalls.length = 0;
  await click('从网址生成');
  await label('请求地址').waitFor();
  await label('配置名称').fill('docs-image ' + uid);
  assert.equal(await label('模型 ID').inputValue(), 'docs-image');
  assert.equal(await page.locator('dialog input[type=checkbox]:visible').count(), 0);
  assert(await btn('确认保存草稿').isDisabled());
  await shot('image-draft-result');
  await click('校验并预览');
  const plans = JSON.parse(await page.locator('#preview').innerText());
  assert.equal(plans[0].body.model, 'docs-image');
  assert.equal(plans[1].url, 'http://mock:9090/v1/images/edits');
  assert(plans[1].body.image);
  assert.equal(plans[2].url, 'http://mock:9090/v1/tasks/TASK_ID');
  await label('API Key').fill(randomUUID());
  assert.equal(await page.locator('#preview').count(), 0);
  await click('校验并预览');
  await page.locator('#preview').waitFor();
  assert.deepEqual(draftCalls, ['/studio/image-models/document', '/studio/assist']);
  await click('确认保存草稿');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  page.off('request', trackDraft);
  assert.deepEqual(draftCalls, [
    '/studio/image-models/document',
    '/studio/assist',
    '/studio/image-models',
  ]);
  const imported = table.getByRole('row').filter({ hasText: 'docs-image' });
  await imported.getByRole('switch', { checked: false }).waitFor();
  assert.equal(await imported.locator('.defaultMark').count(), 0);
  assert(await imported.getByTitle('试用图生图（打开工作台）').isDisabled());
  await imported.getByTitle('编辑', { exact: true }).click();
  assert.equal(await label('配置名称').inputValue(), 'docs-image ' + uid);
  await click('HTTP 模板');
  assert.equal(await page.locator('dialog').getByLabel('请求方法').inputValue(), 'POST');
  assert.equal(await label('请求头值 1').inputValue(), 'Bearer {{apiKey}}');
  assert.equal(await label('提示词路径').inputValue(), 'prompt');
  assert.equal(await label('编辑路径').inputValue(), '/v1/images/edits');
  assert.equal(await page.locator('dialog').getByLabel('图片路径').inputValue(), 'data[].b64_json');
  assert.equal(await label('轮询路径').inputValue(), '/v1/tasks/{{taskId}}');
  await page.getByTitle('关闭', { exact: true }).click();
  await imported.getByRole('switch', { checked: false }).click();
  await imported.getByRole('switch', { checked: true }).waitFor();
  await checkDraftSafety(page);
  page.off('dialog', accept);
  await checkCancellations(page, imported);
  page.on('dialog', accept);
  await automatic.filter({ hasText: 'docs-image ' + uid }).waitFor({ state: 'attached' });
  await label('生图模型').selectOption('');
  // 已在图像工作台，直接回到对应设置，分别核对加载结果与渲染。
  const [imageSettings] = await Promise.all([
    page.waitForResponse('**/studio/settings'),
    navigate(page, '设置'),
  ]);
  assert.equal(imageSettings.status(), 200);
  assert((await imageSettings.json()).models.some((m: { name: string }) => m.name === 'docs-image ' + uid));
  await imported.getByTitle('删除', { exact: true }).click();
  await imported.waitFor({ state: 'detached' });
  const models = [
    ['Chat Completions', '通义千问', 'text-', '/compatible-mode/v1/chat/completions', '文本'],
    ['Qwen TTS', '千问语音', 'tts-', '/api/v1/services/audio/tts/SpeechSynthesizer', '语音合成'],
    ['Qwen Omni Realtime', '千问实时', 'live-', '/api-ws/v1/realtime', '实时语音'],
  ];
  for (const [p, name, prefix, route, category] of models) {
    await navigate(page, category, '设置');
    const configs = page.getByRole('table', { name: category + '模型配置' });
    await configs.getByRole('columnheader', { name: '操作' }).waitFor();
    assert(await configs.evaluate((el) => el.scrollWidth <= el.parentElement!.clientWidth));
    await shot('settings-' + prefix + 'table');
    await click('新增' + category + '模型');
    await label('协议预设').selectOption(p);
    await label('配置名称').fill(name);
    await label('请求地址').fill('http://mock:9090' + route);
    if (p === 'Qwen TTS') {
      const upstream = label('上游模型 ID');
      const url = label('请求地址');
      const voice = label('默认音色');
      const workspace = 'test.cn-beijing.maas.aliyuncs.com';
      assert.equal(await label('音色列表').count(), 0);
      assert(await voice.isDisabled());
      await url.fill(workspace + '/compatible-mode/v1');
      await upstream.fill('qwen-audio-3.1-tts-plus');
      assert.equal(await url.inputValue(), 'https://' + workspace + route);
      await label('协议预设').selectOption('OpenAI Speech');
      assert(await label('音色列表').isVisible());
      await label('协议预设').selectOption('Qwen TTS');
      assert.equal(await url.inputValue(), 'https://' + workspace + route);
      assert.deepEqual(await voice.locator('option').allTextContents(), [
        '龙安灵心',
        '许南川',
        '龙安欢',
        '龙安风悦',
      ]);
      await voice.selectOption({ label: '许南川' });
      await upstream.fill('qwen3-tts-flash');
      assert.equal(
        await url.inputValue(),
        'https://' + workspace + '/api/v1/services/aigc/multimodal-generation/generation',
      );
      assert.equal(await voice.inputValue(), 'Cherry');
      await voice.selectOption({ label: '小野杏' });
      assert.equal(await voice.inputValue(), 'Ono Anna');
      await upstream.fill('qwen-audio-3.1-tts-flash');
      assert.equal(await voice.locator('option').count(), 153);
      await voice.selectOption({ label: '于小云' });
      await url.fill('https://test.ap-southeast-1.maas.aliyuncs.com');
      await url.blur();
      assert.equal(await voice.locator('option').count(), 84);
      assert.notEqual(await voice.inputValue(), 'yuxiaoyun_v3.1');
      await upstream.fill('qwen-audio-3.0-tts-plus');
      assert.equal(await voice.inputValue(), 'longanlingxin');
      await upstream.fill('qwen-audio-3.1-tts-plus');
      await url.fill('http://mock:9090/compatible-mode/v1');
      await voice.selectOption({ label: '许南川' });
      await url.blur();
      assert.equal(await url.inputValue(), 'http://mock:9090' + route);
      await shot('qwen-tts');
    } else if (p === 'Qwen Omni Realtime') {
      const upstream = label('上游模型 ID');
      const url = label('请求地址');
      const voice = label('默认音色');
      const workspace = 'test.cn-beijing.maas.aliyuncs.com';
      const latest = 'qwen3.8-omni-flash-realtime';
      assert.equal(await label('音色列表').count(), 0);
      assert(await voice.isDisabled());
      assert.equal(await page.locator('#qwenAudioModels option').count(), 6);
      await url.fill('https://dashscope.aliyuncs.com');
      await upstream.fill(latest);
      await page.getByText(/Omni 3.8 需要专属域名/).waitFor();
      await url.fill(workspace + '/compatible-mode/v1');
      await url.blur();
      assert.equal(await url.inputValue(), 'wss://' + workspace + route);
      assert.equal(await voice.locator('option').count(), 56);
      assert.equal(await voice.locator('option:checked').innerText(), '甜甜');
      await voice.selectOption({ label: '龙安灵心' });
      assert.equal(await voice.inputValue(), 'longanlingxin');
      await upstream.fill('qwen3.5-omni-plus-realtime');
      assert.equal(await url.inputValue(), 'wss://' + workspace + route);
      assert.equal(await voice.inputValue(), 'Tina');
      assert.equal(await voice.locator('option[value="longanlingxin"]').count(), 0);
      await voice.selectOption({ label: '清欢' });
      assert.equal(await voice.inputValue(), 'Liora Mira');
      await upstream.fill('qwen3-omni-flash-realtime-2025-09-15');
      assert.equal(await voice.locator('option').count(), 17);
      assert.equal(await voice.locator('option:checked').innerText(), '芊悦');
      await upstream.fill('qwen3-tts-flash-realtime');
      assert(await voice.isDisabled());
      await upstream.fill(latest);
      await label('协议预设').selectOption('OpenAI Realtime');
      assert(await label('音色列表').isVisible());
      await label('协议预设').selectOption(p);
      assert.equal(await url.inputValue(), 'wss://' + workspace + route);
      await url.fill('wss://' + workspace + route + '?model=qwen3.5-omni-flash-realtime');
      await url.blur();
      assert.equal(await url.inputValue(), 'wss://' + workspace + route);
      await url.fill('http://mock:9090/compatible-mode/v1');
      await voice.selectOption({ label: '龙安灵心' });
      await url.blur();
      assert.equal(await url.inputValue(), 'http://mock:9090' + route);
    } else await label('上游模型 ID').fill('sample');
    const secret = randomUUID();
    await label('API Key').fill(secret);
    if (p === 'Qwen Omni Realtime') await shot('live-config');
    await page.locator('dialog summary').click();
    await label('稳定别名').fill(prefix + uid);
    await click('校验并预览');
    await page.locator('#preview').waitFor();
    const preview = await page.locator('#preview').innerText();
    assert(!preview.includes('?key=') && !preview.includes(secret));
    if (p === 'Qwen TTS') {
      const [req] = JSON.parse(preview);
      assert.equal(req.url, 'http://mock:9090' + route);
      assert.equal(req.body.input.voice, 'xunanchuan_v3.1');
    } else if (p === 'Qwen Omni Realtime') {
      const [req] = JSON.parse(preview);
      assert.equal(req.url, 'ws://mock:9090' + route + '?model=qwen3.8-omni-flash-realtime');
      assert.equal(req.setup.session.audio.output.voice, 'longanlingxin');
    }
    const write = page.waitForRequest(
      (req) => req.url().endsWith('/studio/models') && req.method() === 'POST',
    );
    await click('保存');
    const data = (await write).postDataJSON();
    if (p === 'Qwen TTS') {
      assert.deepEqual(data.model.voices, ['xunanchuan_v3.1']);
      assert.equal(data.connection.base, 'http://mock:9090');
      assert.equal(data.model.template.route, route);
    } else if (p === 'Qwen Omni Realtime') {
      assert.deepEqual(data.model.voices, ['longanlingxin']);
      assert.equal(data.connection.base, 'http://mock:9090');
      assert.equal(data.model.template.route, route);
    }
    await page.locator('dialog').waitFor({ state: 'hidden' });
  }
  const liveModel = page.getByRole('row').filter({ hasText: 'live-' + uid });
  await liveModel.getByTitle('编辑', { exact: true }).click();
  assert.equal(await label('默认音色').inputValue(), 'longanlingxin');
  assert.equal(await label('API Key').inputValue(), '');
  await label('请求地址').fill('test.ap-southeast-1.maas.aliyuncs.com');
  await page.getByText(/原密钥发送到 https:\/\/test.ap-southeast-1.maas.aliyuncs.com/).waitFor();
  await page.getByTitle('关闭', { exact: true }).click();
  const oldLive = page
    .getByRole('row')
    .filter({ has: page.getByRole('heading', { name: /^Qwen Omni Realtime / }) });
  await oldLive.getByTitle('编辑', { exact: true }).click();
  assert.equal(await label('默认音色').inputValue(), 'Liora Mira');
  assert.equal(await label('请求地址').inputValue(), 'http://mock:9090/api-ws/v1/realtime');
  await label('默认音色').selectOption({ label: '晨煦' });
  const saveLive = page.waitForRequest(
    (r) => r.url().endsWith('/studio/models') && r.method() === 'PUT',
  );
  await click('保存');
  assert.deepEqual((await saveLive).postDataJSON().model.voices, ['Ethan', 'kept-omni']);
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await navigate(page, '语音合成', '设置');
  const qwen = page.getByRole('row').filter({ hasText: 'tts-' + uid });
  await qwen.getByTitle('编辑', { exact: true }).click();
  assert.equal(await label('默认音色').inputValue(), 'xunanchuan_v3.1');
  assert.equal(await label('请求地址').inputValue(), 'http://mock:9090' + models[1][3]);
  assert.equal(await label('API Key').inputValue(), '');
  await label('上游模型 ID').fill('qwen3-tts-flash');
  assert.equal(await page.getByText(/原密钥发送到/).count(), 0);
  await label('请求地址').fill('example.cn-beijing.maas.aliyuncs.com');
  await page.getByText(/原密钥发送到 https:\/\/example.cn-beijing.maas.aliyuncs.com/).waitFor();
  await page.getByTitle('关闭', { exact: true }).click();
  const old = page.getByRole('row').filter({ hasText: '百炼旧配置' });
  await old.getByTitle('编辑', { exact: true }).click();
  await label('默认音色').selectOption({ label: '龙安风悦' });
  const update = page.waitForRequest(
    (req) => req.url().endsWith('/studio/models') && req.method() === 'PUT',
  );
  await click('保存');
  assert.deepEqual((await update).postDataJSON().model.voices, [
    'longanfengyue_v3.1',
    'kept-custom',
  ]);
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await navigate(page, '文本', '设置');
  const textCard = page.getByRole('row').filter({ hasText: 'text-' + uid });
  await textCard.getByRole('button', { name: '设为默认' }).click();
  await textCard.getByText('当前默认').waitFor();
  const defaults = async () => {
    const res = await page.request.get('http://127.0.0.1:18787/v1/models');
    const { catalog } = await res.json();
    return catalog
      .filter((m: { kind: string }) => m.kind === 'text')
      .map((m: { alias: string }) => m.alias);
  };
  assert.deepEqual(await defaults(), ['text-' + uid]);
  await textCard.getByRole('switch').click();
  await textCard.getByText('默认已停用').waitFor();
  assert.deepEqual(await defaults(), []);
  await textCard.getByRole('switch').click();
  await textCard.getByText('当前默认').waitFor();
  await textCard.getByTitle('编辑', { exact: true }).click();
  assert.equal(await label('API Key').inputValue(), '');
  assert.equal(await label('请求地址').inputValue(), 'http://mock:9090' + models[0][3]);
  await label('请求地址').fill('https://example.invalid/other');
  await page.getByText(/原密钥发送到 https:\/\/example.invalid/).waitFor();
  await label('请求地址').fill('http://mock:9090' + models[0][3]);
  await click('保存');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  assert.equal(await page.getByText('项目接入').count(), 0);
  assert.equal(
    await page
      .getByRole('row')
      .filter({ hasText: 'tts-' + uid })
      .count(),
    0,
  );
  await page.locator('.modelSettings').evaluate((el) => el.scrollTo(0, 0));
  await shot('settings-text');
  const purposes = page.locator('details.purposeDefaults');
  await purposes.locator('summary').click();
  const structured = label('纯文本 JSON默认模型');
  const vision = label('图文理解默认模型');
  assert.equal(await structured.inputValue(), 'inherit');
  for (const value of ['off', 'inherit']) {
    await structured.selectOption(value);
    const written = page.waitForResponse(r => r.url().endsWith('/studio/purpose-defaults') && r.ok());
    await click('保存纯文本 JSON');
    await written;
    await purposes.getByRole('status').waitFor();
    await purposes.locator('select:enabled').first().waitFor();
    assert.equal(await structured.inputValue(), value);
    assert.equal(await vision.inputValue(), 'inherit');
    if (value === 'off') {
      await purposes.getByText('已单独停用', { exact: true }).waitFor();
      await shot('settings-purposes');
    }
  }
  await purposes.locator('summary').click();
  await checkTextTrial(browser, 'text-' + uid);
  await textCard.getByText('试用', { exact: true }).click();
  assert.equal(await label('文本模型').inputValue(), 'text-' + uid);
  await label('文本消息').fill('描写清晨的山峦');
  await click('发送');
  await page.locator('.turnTools').getByRole('button', { name: '复制' }).waitFor();
  assert.deepEqual(await page.locator('.turnTools button').allTextContents(), ['复制']);
  await checkView(page, '文本对话', 'main.modality:not([hidden])', '.primary');
  await shot('text');
  await click('复制');
  await page.getByText('已复制', { exact: true }).waitFor();
  await label('文本消息').fill('再写一句');
  await navigate(page, '语音合成', '工作台');
  await navigate(page, '文本', '工作台');
  const nextTurn = page.waitForRequest('**/studio/chat/completions');
  await label('文本消息').press('Control+Enter');
  const messages = (await nextTurn).postDataJSON().messages;
  assert.deepEqual(
    messages.map((m: { role: string }) => m.role),
    ['user', 'assistant', 'user'],
  );
  assert.equal(messages[2].content, '再写一句');
  await page.locator('.turnTools').nth(1).waitFor();
  await navigate(page, '语音合成', '工作台');
  await label('语音合成模型').selectOption('tts-' + uid);
  assert.equal(await label('朗读文本').inputValue(), '');
  const speaker = label('选择音色');
  assert.equal(await speaker.inputValue(), 'xunanchuan_v3.1');
  assert.equal(await speaker.locator('option:checked').innerText(), '许南川');
  await speaker.selectOption({ label: '龙安欢' });
  await label('朗读文本').fill('清晨的山峦');
  const synthesis = page.waitForRequest('**/studio/audio/speech');
  await click('合成语音');
  assert.equal((await synthesis).postDataJSON().voice, 'longanhuan_v3.1');
  await page.locator('audio').waitFor();
  await page.waitForFunction(() => document.querySelector('audio')?.duration === 1);
  await page.getByText('千问语音 · 龙安欢').waitFor();
  await checkView(page, '合成音频', 'main.modality:not([hidden])', '.primary, a');
  await shot('speech');
  await page.locator('audio').evaluate(async (audio: HTMLAudioElement) => {
    await audio.play();
    if (audio.paused) throw new Error('试听失败');
    audio.pause();
  });
  const download = page.waitForEvent('download');
  await page.getByText('下载音频').click();
  assert(!(await (await download).failure()));
  await navigate(page, '语音合成', '设置');
  await qwen.getByTitle('编辑', { exact: true }).click();
  assert.equal(await label('默认音色').inputValue(), 'xunanchuan_v3.1');
  await label('默认音色').selectOption({ label: '龙安灵心' });
  await click('保存');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  await navigate(page, '语音合成', '工作台');
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLSelectElement>('main:not([hidden]) select[aria-label="选择音色"]')
        ?.value === 'longanlingxin_v3.1',
  );
  await page.getByText('千问语音 · 龙安欢').waitFor();
  const textLog = page.waitForResponse('**/studio/billing?source=chat&page=1');
  await navigate(page, '文本', '历史');
  const report = await (await textLog).json();
  const history = page.locator('main.callHistory');
  await history
    .getByText('text-' + uid, { exact: true })
    .first()
    .waitFor();
  assert.equal(await history.locator('tbody tr').count(), 2);
  assert.equal(await history.locator('time').count(), 2);
  assert((await history.innerText()).includes('成功'));
  assert((await history.innerText()).includes('输入 100 · 输出 20'));
  assert(!(await history.innerText()).includes('清晨'));
  await shot('text-history');
  const viewport = page.viewportSize()!;
  for (const width of widths(740, 850, 1060)) {
    await page.setViewportSize({ width, height: 720 });
    await checkView(page, '文本历史', '.callHistory');
  }
  await page.setViewportSize(viewport);
  const detail = history.locator('dialog[open]');
  await history.locator('tbody tr').first().click();
  await detail.getByRole('heading', { name: '文本调用详情' }).waitFor();
  assert.equal(await detail.locator('b').innerText(), 'text-' + uid);
  assert.deepEqual(await detail.locator('.recordUsage dd').allTextContents(), ['120', '100', '20']);
  for (const key of ['上游模型', '耗时', '开始时间', '结束时间', '调用 ID', '请求 ID'])
    await detail.getByText(key, { exact: true }).waitFor();
  assert(!(await detail.innerText()).includes('清晨'));
  assert.equal(
    await detail.locator('.succeeded').evaluate((el) => getComputedStyle(el).color),
    await history
      .locator('td .succeeded')
      .first()
      .evaluate((el) => getComputedStyle(el).color),
  );
  await shot('text-history-detail');
  await page.keyboard.press('Escape');
  await detail.waitFor({ state: 'hidden' });
  await label('历史月份').fill('2002-03');
  await history.getByText(/共 26 条/).waitFor();
  assert.equal(await history.locator('tbody tr').count(), 25);
  await shot('text-history-pages');
  const olderRow = history.locator('tbody tr').nth(20);
  await olderRow.scrollIntoViewIfNeeded();
  const scrollTop = await history.evaluate((el) => el.scrollTop);
  assert(scrollTop > 0);
  await olderRow.click();
  await detail.waitFor();
  await page.keyboard.press('Escape');
  await detail.waitFor({ state: 'hidden' });
  assert.equal(await history.evaluate((el) => el.scrollTop), scrollTop);
  await click('下一页');
  await history.getByText('2 / 2', { exact: false }).waitFor();
  assert.equal(await history.locator('tbody tr').count(), 1);
  await history.getByRole('button', { name: '详情' }).press('Enter');
  await detail
    .getByText(/2002.+北京时间/)
    .first()
    .waitFor();
  assert.deepEqual(await detail.locator('.recordUsage dd').allTextContents(), ['1', '—', '—']);
  await page.getByTitle('关闭', { exact: true }).click();
  assert.equal(await label('历史月份').inputValue(), '2002-03');
  await history.getByText('2 / 2', { exact: false }).waitFor();
  await click('上一页');
  await history.getByText('1 / 2', { exact: false }).waitFor();
  assert.equal(await history.locator('tbody tr').count(), 25);
  await navigate(page, '语音合成', '历史');
  await history.getByText('tts-' + uid, { exact: true }).waitFor();
  assert.equal(await history.locator('tbody tr').count(), 1);
  assert.equal(await history.locator('audio').count(), 0);
  await history.getByRole('button', { name: '详情' }).click();
  await detail.getByRole('heading', { name: '语音合成调用详情' }).waitFor();
  await detail.getByText('qwen-audio-3.1-tts-plus', { exact: true }).waitFor();
  assert.deepEqual(await detail.locator('.recordUsage dd').allTextContents(), ['—', '—', '—']);
  assert.equal(await detail.locator('audio').count(), 0);
  assert(!(await detail.innerText()).includes('清晨'));
  await page.keyboard.press('Escape');
  await navigate(page, '实时语音', '工作台');
  await label('实时语音模型').selectOption('live-' + uid);
  const liveVoice = page.getByRole('combobox', { name: '选择音色' });
  assert.equal(await liveVoice.locator('option:checked').innerText(), '龙安灵心');
  await page.getByRole('combobox', {name:'风格'}).selectOption('治愈');
  await liveVoice.selectOption({ label: '予安' });
  await page.getByText(/无法用文本试听/).waitFor();
  assert.equal(await page.getByRole('button', {name:'试听音色'}).count(),0);
  await shot('omni-voice');
  // 只在启用模拟麦克风的 Chrome 中记录轨道状态，不读取音频内容。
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
  const ticket = page.waitForRequest('**/studio/realtime/sessions');
  const connected = page.waitForEvent('websocket');
  await click('连接会话');
  assert.equal((await ticket).postDataJSON().voice, 'Theo Calm');
  const liveSocket = await connected;
  assert(await liveVoice.isDisabled());
  await click('开始说话');
  await btn('结束发言').waitFor();
  await page.waitForTimeout(650);
  await checkView(page, '实时发言', 'main.modality:not([hidden])', '.callActions button');
  await shot('recording');
  assert(
    await page
      .locator('.micMark svg')
      .evaluate(
        (el) => getComputedStyle(el).color !== getComputedStyle(el.parentElement!).backgroundColor,
      ),
  );
  await click('结束发言');
  await page.getByText('Qwen live OK').waitFor();
  assert.deepEqual(await mic.evaluate((tracks) => tracks.map((t) => t.readyState)), ['ended']);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('mobile-live');
  await page.getByRole('button', { name: '打开导航' }).click();
  await page.getByRole('dialog', { name: '导航' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: '导航' }).waitFor({ state: 'hidden' });
  assert(!liveSocket.isClosed());
  await click('开始说话');
  await btn('结束发言').waitFor();
  await page.waitForTimeout(300);
  const disconnected = liveSocket.waitForEvent('close');
  const liveLog = page.waitForResponse('**/studio/billing?source=realtime&page=1');
  await navigate(page, '实时语音', '历史');
  await disconnected;
  const log = await liveLog;
  assert.equal(log.status(),200);
  assert((await log.json()).logs.some((call: { alias: string }) => call.alias === 'live-' + uid));
  assert.deepEqual(await mic.evaluate((tracks) => tracks.map((t) => t.readyState)), [
    'ended',
    'ended',
  ]);
  await history.getByText('live-' + uid, { exact: true }).waitFor();
  await history.getByText('成功', { exact: true }).waitFor();
  await history.getByText('输入 4 · 输出 7', { exact: true }).waitFor();
  assert.equal(await history.locator('tbody tr').count(), 1);
  assert(!(await history.innerText()).includes('Qwen live OK'));
  assert(await history.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot('mobile-live-history');
  await navigate(page, '文本', '工作台');
  assert((await page.locator('.turns').innerText()).includes('清晨'));
  for (const part of ['.answer', '.turnTools']) {
    const box = (await page.locator('.turns').locator(part).last().boundingBox())!;
    assert(box.x >= 0 && box.x + box.width <= 390);
  }
  await shot('mobile-text');
  await navigate(page, '实时语音', '工作台');
  await btn('连接会话').waitFor();
  await navigate(page, '语音合成', '工作台');
  await shot('mobile-speech');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('navigation', { name: '主导航' }).waitFor();
  await navigate(page, '实时语音', '历史');
  await history.getByText('live-' + uid, { exact: true }).waitFor();
  await history.locator('tbody tr').first().click();
  await detail.getByRole('heading', { name: '实时语音调用详情' }).waitFor();
  assert.deepEqual(await detail.locator('.recordUsage dd').allTextContents(), ['11', '4', '7']);
  assert(!(await detail.innerText()).includes('Qwen live OK'));
  await page.getByTitle('关闭', { exact: true }).click();
  await navigate(page, '实时语音', '工作台');
  const connecting = page.waitForEvent('websocket');
  await click('连接会话');
  const openSocket = await connecting;
  await click('开始说话');
  await btn('结束发言').waitFor();
  assert.equal(await mic.evaluate((tracks) => tracks.at(-1)?.readyState), 'live');
  const hidden = openSocket.waitForEvent('close');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Reflect.deleteProperty(document, 'hidden');
  });
  await hidden;
  await page.getByText('页面已隐藏，实时会话已断开').waitFor();
  assert.equal(await mic.evaluate((tracks) => tracks.at(-1)?.readyState), 'ended');
  await click('本次会话指令');
  await label('本次会话指令').fill('hold-first');
  await click('连接会话');
  await click('开始说话');
  await btn('结束发言').waitFor();
  await page.waitForTimeout(320);
  await click('结束发言');
  await page.getByRole('heading', { name: '正在播放' }).waitFor();
  await page.getByText('waiting', { exact: true }).waitFor();
  await click('打断回复');
  await page.getByRole('heading', { name: '可以开始说话' }).waitFor({ timeout: 2000 });
  await click('断开');
  assert.equal(await label('本次会话指令').inputValue(), '');
  await label('自动断句').check();
  const nextTicket = page.waitForRequest('**/studio/realtime/sessions');
  await click('连接会话');
  assert.equal((await nextTicket).postDataJSON().instructions, undefined);
  await click('开始收音');
  await btn('停止收音').waitFor();
  await shot('auto-capture');
  await click('停止收音');
  await btn('开始收音').waitFor();
  assert(await mic.evaluate((tracks) => tracks.every((t) => t.readyState === 'ended')));
  await click('断开');
  await label('自动断句').uncheck();
  const direction = label('转录方向');
  assert.equal(await direction.inputValue(), '');
  const number = await mic.evaluate(tracks => tracks.length);
  await direction.selectOption('both');
  await page.getByText(/可能额外收费/).waitFor();
  await label('本次会话指令').fill('hold-first');
  assert.equal(await mic.evaluate(tracks => tracks.length), number);
  await shot('omni-both');
  await click('连接会话');
  for (const first of [true, false]) {
    await click('开始说话');
    await btn('结束发言').waitFor();
    assert(!await direction.count());
    await page.waitForTimeout(380);
    await click('结束发言');
    if (first) {
      await page.locator('.captionList').getByText(/waiting/).waitFor();
      await click('打断回复');
      await page.getByText('第 1 轮 · 已打断').waitFor();
    }
  }
  const captions = page.locator('.captionList');
  await captions.getByText(/本人终稿/).waitFor();
  await captions.getByText(/模型终稿/).waitFor();
  assert.equal(await captions.locator('section').count(), 2);
  assert.doesNotMatch(await captions.innerText(), /late/);
  await shot('omni-captions');
  await click('断开');
  assert.equal(await captions.count(), 0);
  assert(await mic.evaluate(tracks => tracks.every(t => t.readyState === 'ended')));
  await navigate(page, '语音识别', '设置');
  await click('新增语音识别模型');
  await label('协议预设').selectOption('Qwen ASR Realtime');
  const asrDialog = page.getByRole('dialog');
  assert(!await asrDialog.getByLabel('启用配置').isChecked());
  assert(!await asrDialog.getByLabel('设为实时识别默认').isChecked());
  await label('配置名称').fill('独立字幕');
  await label('请求地址').fill('http://mock:9090');
  await label('API Key').fill('test-browser');
  await click('校验并预览');
  await asrDialog.getByText(/本地校验通过/).waitFor();
  assert(!((await page.locator('#preview').innerText()).includes('test-browser')));
  await shot('asr-config');
  await click('保存');
  const asrRow = page.getByRole('row').filter({ hasText: '独立字幕' });
  await asrRow.getByRole('switch').click();
  await asrRow.getByText('已启用').waitFor();
  assert.equal(await asrRow.getByText('试转写').count(), 0);
  await asrRow.getByLabel('复制非敏感配置').click();
  assert(!await asrDialog.getByLabel('启用配置').isChecked());
  assert(!await asrDialog.getByLabel('设为实时识别默认').isChecked());
  assert.equal(await asrDialog.getByLabel('API Key').inputValue(), '');
  await page.keyboard.press('Escape');
  await asrRow.getByRole('button', { name: '试用', exact: true }).click();
  await page.getByText(/可能按音频时长收费/).waitFor();
  await shot('asr-notice');
  await click('确认并连接识别');
  for (const first of [true, false]) {
    await click('开始收音');
    await btn('停止收音').waitFor();
    await page.waitForTimeout(450);
    await click('停止收音');
    if (first) {
      await captions.getByText(/修订乙/).waitFor();
      await click('打断等待');
      await captions.getByText(/第 1 轮 · 已打断/).waitFor();
    }
  }
  await captions.getByText(/识别终稿2/).waitFor();
  assert(await mic.evaluate(tracks => tracks.every(t => t.readyState === 'ended')));
  await shot('asr-captions');
  await click('结束会话');
  await btn('确认并连接识别').waitFor();
  assert.equal(await captions.count(), 0);
  for (const hide of [true, false]) {
    await click('确认并连接识别');
    await click('开始收音');
    await btn('停止收音').waitFor();
    assert.equal(await mic.evaluate(tracks => tracks.at(-1)?.readyState), 'live');
    if (hide) {
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        Reflect.deleteProperty(document, 'hidden');
      });
      await page.getByText('页面已隐藏，实时识别已断开').waitFor();
    } else await navigate(page, '语音识别', '设置');
    assert.equal(await mic.evaluate(tracks => tracks.at(-1)?.readyState), 'ended');
  }
  await asrRow.getByLabel('删除').click();
  await asrRow.waitFor({ state: 'hidden' });
  await click('新增语音识别模型');
  await label('协议预设').selectOption('Qwen Audio ASR');
  assert.equal(await asrDialog.getByLabel('上游模型 ID').inputValue(), 'qwen-audio-3.1-asr-flash');
  assert(!await asrDialog.getByLabel('设为默认').isChecked());
  await label('配置名称').fill('百炼录音示例');
  await label('请求地址').fill('http://mock:9090');
  await label('API Key').fill('test-browser');
  await click('校验并预览');
  await asrDialog.getByText(/本地校验通过/).waitFor();
  const filePreview = await page.locator('#preview').innerText();
  assert.match(filePreview, /input_audio/);
  assert.doesNotMatch(filePreview, /test-browser|multipart/);
  await shot('qwen-file-preset');
  await click('保存');
  const fileRow = page.getByRole('row').filter({ hasText: '百炼录音示例' });
  await fileRow.getByText('阿里百炼 · 文件转写').waitFor();
  await fileRow.getByRole('button', { name: '试转写' }).click();
  const fileTrial = page.getByRole('dialog', { name: '试转写' });
  await fileTrial.locator('input[type=file]').setInputFiles({
    name: 'demo.wav', mimeType: 'audio/wav',
    buffer: Buffer.from(await (await fetch('http://127.0.0.1:19090/voice.wav')).arrayBuffer()),
  });
  await click('确认发送并试转写');
  await fileTrial.getByText('第一句。后一句。').waitFor();
  await shot('qwen-file-trial');
  await page.keyboard.press('Escape');
  await fileRow.getByLabel('删除').click();
  await fileRow.waitFor({ state: 'hidden' });
  await navigate(page, '语音识别', '工作台');
  await label('识别方式').selectOption('file');
  await mic.dispose();
  await checkSettingsTranscription(browser);
  await checkVoicePicker(browser);
  await navigate(page, '语音识别', '工作台');
  const recordingSample = await fetch('http://127.0.0.1:19090/voice.wav');
  await page.locator('input[aria-label="选择录音文件"]').setInputFiles({
    name: 'secret-name.wav',
    mimeType: 'audio/wav',
    buffer: Buffer.from(await recordingSample.arrayBuffer()),
  });
  await click('开始识别');
  await page.locator('.recognition .answer').filter({ hasText: '早上好' }).waitFor();
  await shot('recognition');
  await navigate(page, '语音识别', '历史');
  await history.getByText('成功', { exact: true }).first().waitFor();
  assert.doesNotMatch(await history.innerText(), /secret-name|早上好/);
  await navigate(page, '语音识别', '设置');
  await click('新增语音识别模型');
  await page.locator('dialog[open]').waitFor();
  assert.equal(await page.locator('dialog[open]').getByLabel('音色列表').count(), 0);
  await shot('recognition-settings');
  await page.keyboard.press('Escape');
  await navigate(page, '语音合成', '工作台');
  const synth = label('语音合成模型');
  const option = await synth
    .locator('option')
    .filter({ hasText: 'OpenAI Speech' })
    .first()
    .getAttribute('value');
  await synth.selectOption(option!);
  await label('边合成边播放').check();
  for (const input of ['play-before-end', 'cancel-audio']) {
    await label('朗读文本').fill(input);
    await click('合成语音');
    await page.getByText('正在合成', { exact: true }).waitFor();
    if (input === 'play-before-end') {
      await page.waitForFunction(() => {
        const audio = document.querySelector<HTMLAudioElement>('main:not([hidden]) .clip audio');
        return audio && audio.currentTime > 0;
      });
      assert.equal(await page.getByRole('link', { name: '下载音频' }).count(), 0);
      await fetch('http://127.0.0.1:19090/finish-audio');
      await page.getByRole('link', { name: '下载音频' }).waitFor();
      await page.waitForFunction(() =>
        Array.from(
          document.querySelectorAll<HTMLAudioElement>('main:not([hidden]) .clip audio'),
        ).some(
          (a) =>
            a.currentSrc.startsWith('blob:') &&
            Number.isFinite(a.duration) &&
            a.duration > 0 &&
            !a.error,
        ),
      );
      await shot('speech-stream');
    } else {
      await click('取消合成');
      await page.getByText(/已取消合成/).waitFor();
      assert.equal(await page.getByRole('link', { name: '下载音频' }).count(), 0);
    }
  }
  await navigate(page, '图像', '工作台');
  await shot('workbench-image');
  // Reproduce a call settling while its details are open, without any additional model traffic.
  let reading = 0;
  await page.route('**/studio/billing?source=chat&page=1', (route) => {
    const log = report.logs[0];
    const update =
      reading++ === 0
        ? { status: 'active', ended: null, units: {} }
        : { status: 'failed', code: 'PROVIDER', units: { input: 0 } };
    return route.fulfill({ json: { ...report, logs: [{ ...log, ...update }] } });
  });
  await navigate(page, '文本', '历史');
  await history.locator('tbody .active').click();
  await detail.locator('.active').waitFor();
  await detail.getByText('PROVIDER', { exact: true }).waitFor();
  await detail.getByText('失败', { exact: true }).waitFor();
  assert.deepEqual(await detail.locator('.recordUsage dd').allTextContents(), ['—', '0', '—']);
  await page.keyboard.press('Escape');
  await checkCapabilityTests(page);
  assert.deepEqual(errors, []);
  console.log(
    'PASS standalone model setup, key retention, copy, toggles, model previews, category navigation, independent text and speech, playable WAV download, fake microphone WebSocket, navigation cleanup and mobile',
  );
} catch (e) {
  console.log(errors, await page.locator('strong').allTextContents());
  throw e;
} finally {
  await browser.close();
}
