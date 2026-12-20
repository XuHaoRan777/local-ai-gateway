import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { plan } from '../../packages/ai-core/src/index.ts';
import { preset, template as strictTemplate } from '../../packages/contracts/index.ts';
import { readImageDraft } from '../../apps/api/src/modules/models/image-draft.ts';
import { makeDraft, buildImageConfig } from '../../apps/web/src/features/settings/imageConfig.ts';
import { asyncImageDocument } from '../fixtures/image-config.ts';

const base = 'https://api.example.invalid';
const page = asyncImageDocument.replaceAll('http://mock:9090', base);

function exampleDraft() {
  const { base, upstream, template } = readImageDraft('无 JSON', page);
  return { base, upstream, template };
}

test('文档缺少错误响应时，草稿的空错误路径等同于省略，成功取图路径不变', () => {
  const t = preset('configurable-http');
  delete t.error;
  for (const error of [undefined, null, '', '  ', {}, []]) {
    const raw = JSON.stringify({ template: { ...t, error } });
    assert.deepEqual(readImageDraft(raw, 'data[].b64_json').template, t);
  }
});

test('单个错误路径可解开，错误路径异常不影响取图，缺少图片路径不能通过预览', () => {
  const t = preset('configurable-http');
  const read = (error: unknown, images = t.images) =>
    readImageDraft(JSON.stringify({ ...t, error, images }), 'example');
  for (const error of [
    'problem.detail',
    ' $.problem.detail ',
    ['problem.detail'],
    { path: 'problem.detail' },
    { message: 'problem.detail' },
  ])
    assert.equal(read(error).template.error, 'problem.detail');
  for (const error of [['a', 'b'], { message: 'a', code: 'b' }, { path: '$.constructor.x' }, false])
    assert.equal(read(error).template.error, undefined);
  assert(!strictTemplate.safeParse(read(null, []).template).success);
});

test('草稿分别限制出图和本地参考图张数，保留厂商更小的限制和上传字段', () => {
  for (const [max, refs] of [
    [10, 3],
    [2, 16],
    [8, 8],
  ]) {
    const t = preset('OpenAI');
    t.max = max;
    t.refs.max = refs;
    const { template } = readImageDraft(JSON.stringify(t), 'multipart');
    assert.equal(template.max, Math.min(8, max));
    assert.deepEqual(template.refs, { ...t.refs, max: Math.min(8, refs) });
  }
});

test('只移除网关会自动添加的同格式 Content-Type，保留认证头和不匹配的待拒绝项', () => {
  const headers = { Authorization: 'Bearer {{apiKey}}' };
  for (const [format, type] of [
    ['json', 'application/json; charset=utf-8'],
    ['multipart', 'multipart/form-data'],
    ['json', 'text/plain'],
  ]) {
    const t = { ...preset('OpenAI'), format, headers: { ...headers, 'content-Type': type } };
    const result = readImageDraft(JSON.stringify(t), 'example');
    assert.deepEqual(result.template.headers, type === 'text/plain' ? t.headers : headers);
  }
});

test('普通异步接口保留模型识别出的路径，兼容 Python 任务号和无参考图的省略字段', () => {
  const template = {
    ...preset('configurable-http'),
    route: '/create',
    refs: { mode: 'none', max: 0 },
    poll: {
      method: 'GET',
      route: '/jobs/{task_id}',
      id: 'task.id',
      status: 'state',
      done: 'ok',
      failed: 'err',
      interval: 3000,
      timeout: 180,
    },
    images: ['outputs[].link'],
  };
  const draft = readImageDraft(
    JSON.stringify({ base: base + '/', template }),
    'POST ' + base + '/create',
  );
  assert.equal(draft.base, base);
  assert.equal(draft.template.poll?.route, '/jobs/{{taskId}}');
  assert.equal(draft.template.poll?.id, 'task.id');
  assert.deepEqual(draft.template.images, template.images);
});

test('缺少模型 JSON 时可从互相印证的文档示例恢复异步文生图', () => {
  const raw = '未给出响应 JSON';
  const result = readImageDraft(raw, page);
  assert.match(result.notice ?? '', /示例/);
  const t = result.template;
  assert.equal(result.base, base);
  assert.equal(result.upstream, 'gpt-image-2');
  assert.equal(t.route, '/v1/images/generations');
  assert.deepEqual(t.poll, {
    method: 'GET',
    route: '/v1/tasks/{{taskId}}',
    id: 'id',
    status: 'status',
    done: 'completed',
    failed: 'failed',
    interval: 5000,
    timeout: 300,
  });
  assert.deepEqual(t.images, ['result_data[].url']);
  assert.deepEqual(t.fixed, { quality: 'medium' });
  assert.equal(t.resolution[0].value, '1K');
  assert.equal(t.aspectRatio[0].value, '1:1');
  assert.equal(t.refs.max, 0);
  assert.equal(t.defaultCount, 1);
  assert.equal(t.max, 8);
  assert(!JSON.stringify(result).includes('示例提示词'));
});

test('同一文档也有文件上传示例时保留编辑路径和实际参考图上限', () => {
  const mixed = page + '\nPOST /v1/images/edits multipart/form-data -F "image=@example.png"';
  const draft = exampleDraft();
  draft.template.refs = { mode: 'multipart', path: 'image', max: 3 };
  draft.template.editRoute = '/v1/images/edits';
  for (const [site, poll] of [
    [base, draft.template.poll],
    [base, undefined],
    [undefined, draft.template.poll],
    [undefined, undefined],
  ] as const) {
    const raw = JSON.stringify({ ...draft, base: site, template: { ...draft.template, poll } });
    const { template } = readImageDraft(raw, mixed);
    assert.deepEqual(template.refs, draft.template.refs);
    assert.equal(template.editRoute, '/v1/images/edits');
    assert.equal(template.poll?.route, '/v1/tasks/{{taskId}}');
  }
});

test('文档中的 URL 示例不会覆盖有效的内联数组，固定示例图片不会进入请求', () => {
  const draft = exampleDraft();
  draft.template.refs = {
    mode: 'inline',
    path: 'image_urls[]',
    max: 8,
    template: 'data:{{mimeType}};base64,{{base64}}',
  };
  for (const path of ['image_urls', 'image_urls[0]', 'image_urls[]']) {
    draft.template.fixed[path] = 'https://your-image-url.png';
  }
  const { template } = readImageDraft(JSON.stringify(draft), page);
  assert.deepEqual(template.refs, draft.template.refs);
  assert.deepEqual(template.fixed, { quality: 'medium' });
});

test('完整的模型草稿优先于同页示例，保留自定义参数、参考图、返回和轮询', () => {
  const draft = exampleDraft();
  const t = draft.template;
  t.fixed = { quality: 'high', watermark: false };
  t.headers['X-Version'] = 'v2';
  t.max = 3;
  t.resolution = [{ label: '高清', value: '2K' }];
  t.images = ['outputs[].uri'];
  t.usage = { total: 'metrics.tokens' };
  t.poll = { ...t.poll!, interval: 3500, route: '/queue/{{taskId}}', status: 'state' };
  t.refs = { mode: 'multipart', max: 2, path: 'source' };
  t.editRoute = '/v1/images/edits';
  assert.deepEqual(readImageDraft(JSON.stringify(draft), page), draft);
});

test('同一异步端点遗漏轮询时仅补缺项，保留模型选择的参数和编辑方式', () => {
  const draft = exampleDraft();
  delete draft.template.poll;
  draft.template.fixed.quality = 'low';
  draft.template.images = ['artifacts[].url'];
  draft.template.refs = { mode: 'inline', max: 3, path: 'image_urls[]', template: '{{base64}}' };
  const result = readImageDraft(JSON.stringify(draft), page);
  assert.equal(result.template.fixed.quality, 'low');
  assert.deepEqual(result.template.refs, draft.template.refs);
  assert.deepEqual(result.template.images, draft.template.images);
  assert.equal(result.template.poll?.route, '/v1/tasks/{{taskId}}');
});

test('链接为可选时保留可执行文生图，必填或未知时提前说明限制，绝不把链接当作上传能力', () => {
  const draft = exampleDraft();
  for (const mode of ['url', 'urlArray']) {
    const refs = { mode, path: 'image_urls[]', max: 8 };
    const raw = {
      ...draft,
      template: {
        ...draft.template,
        refs,
        editRoute: '/external',
        fixed: { image_urls: ['https://example.invalid/input.png'], quality: 'low' },
      },
    };
    const result = readImageDraft(JSON.stringify(raw), page);
    assert.equal(result.template.refs.max, 0);
    assert.equal(result.template.editRoute, undefined);
    assert.deepEqual(result.template.fixed, { quality: 'low' });
    assert.match(result.notice ?? '', /公网/);
    assert.throws(() => readImageDraft(JSON.stringify(raw), base + '/create'), /公网/);
    const required = { ...raw, template: { ...raw.template, refs: { ...refs, required: true } } };
    assert.throws(() => readImageDraft(JSON.stringify(required), page), /公网/);
  }
});

function previewDraft(raw: unknown) {
  const { base, upstream, template } = readImageDraft(JSON.stringify(raw), page);
  const draft = makeDraft('configurable-http', base! + template.route, upstream!, template);
  draft.alias = 'test-draft';
  const { connection: c, model } = buildImageConfig(draft);
  const m = { ...model, connection: randomUUID() };
  const v = { model: m.alias, prompt: 'test', referenceAssetIds: [] };
  return [
    plan(c, m, '', v),
    ...(template.refs.max ? [plan(c, m, '', v, [{ mime: 'image/png', data: '[图片]' }])] : []),
    plan(c, m, '', undefined, [], 'TASK_ID'),
  ];
}

test('从站点拆出的前缀在生成、编辑和查询三个请求中都只出现一次', () => {
  const draft = exampleDraft();
  draft.base = base + '/v1/';
  draft.template.route = '/images/generations';
  draft.template.refs = { mode: 'multipart', path: 'image', max: 2 };
  for (const prefix of ['', '/v1']) {
    draft.template.editRoute = prefix + '/images/edits';
    draft.template.poll!.route = prefix + '/tasks/{task_id}';
    assert.deepEqual(
      previewDraft(draft).map((r) => r.url),
      ['/v1/images/generations', '/v1/images/edits', '/v1/tasks/TASK_ID'].map(
        (route) => base + route,
      ),
    );
  }
});

test('站点含完整提交地址时只拆分一次，保留独立的查询路径', () => {
  const draft = exampleDraft();
  const endpoint = base + draft.template.route;
  draft.base = endpoint;
  for (const route of ['', draft.template.route]) {
    draft.template.route = route;
    assert.deepEqual(
      previewDraft(draft).map((r) => r.url),
      [endpoint, base + '/v1/tasks/TASK_ID'],
    );
  }
  draft.template.route = '/different';
  assert.throws(() => previewDraft(draft), /站点/);
});

test('可选公网链接清除嵌套或平铺的示例图片，预览保留同级参数', () => {
  const draft = exampleDraft();
  const refs = { mode: 'urlArray', path: 'input.image_urls[]', required: false };
  const image_urls = ['https://example.invalid/sample.png'];
  for (const fixed of [
    { input: { quality: 'low', image_urls } },
    { 'input.quality': 'low', 'input.image_urls[0]': image_urls[0] },
  ]) {
    const plans = previewDraft({ ...draft, template: { ...draft.template, refs, fixed } });
    assert.equal(plans.length, 2);
    assert.deepEqual(plans[0].body.input, { quality: 'low' });
  }
});

test('AI 给出旧版 Data URL 占位符时，用网关能发送的内联模板表示', () => {
  const draft = exampleDraft();
  const refs = { mode: 'inline', max: 8, path: 'image_urls', template: '{{dataUrl}}' };
  const result = readImageDraft(
    JSON.stringify({ ...draft, template: { ...draft.template, refs } }),
    page,
  );
  assert.deepEqual(result.template.refs, {
    mode: 'inline',
    max: 8,
    path: 'image_urls[]',
    template: 'data:{{mimeType}};base64,{{base64}}',
  });
});

test('拒绝非法目标，参考图模板不完整时保留可编辑内容并阻止执行', () => {
  const draft = exampleDraft();
  assert.throws(
    () =>
      readImageDraft(
        JSON.stringify({ ...draft, template: { ...draft.template, route: '//elsewhere.invalid' } }),
        page,
      ),
    /请求路径/,
  );
  const refs = { mode: 'inline', max: 2, path: 'image_urls[]', template: '{{unknown}}' };
  const partial = readImageDraft(
    JSON.stringify({ ...draft, template: { ...draft.template, refs } }),
    page,
  );
  assert.deepEqual(partial.template.refs, refs);
  assert(!strictTemplate.safeParse(partial.template).success);
});

test('未获得匹配的提交与轮询实例时不猜测，拒绝文档外的站点', () => {
  assert.throws(() => readImageDraft('缺少 JSON', page.replace('requests.get', 'other')), /JSON/);
  assert.throws(
    () =>
      readImageDraft(
        '缺少 JSON',
        page.replace('BASE_URL = "' + base, 'BASE_URL = "https://other.invalid'),
      ),
    /JSON/,
  );
  assert.throws(
    () =>
      readImageDraft(
        JSON.stringify({ base: 'https://other.invalid', template: preset('OpenAI') }),
        page,
      ),
    /站点/,
  );
  assert.throws(() => readImageDraft('{"method":"unknown"}', 'example'), /没有识别到/);
});

test('仅回填可识别的字段，不从预设猜测缺失的请求或结果路径', () => {
  const partial = readImageDraft(
    JSON.stringify({
      base,
      upstream: 'art',
      template: {
        route: '/draw',
        fields: { model: 'engine' },
        fixed: { style: 'ink' },
        poll: { id: 'job.id', done: 'ok', failed: 'failed' },
        error: { message: 'problem', code: 'code' },
      },
    }),
    base,
  );
  const t = partial.template;
  assert.equal(t.fields.model, 'engine');
  assert.equal(t.fields.prompt, '');
  assert.deepEqual(t.images, []);
  assert.equal(t.poll?.id, 'job.id');
  assert.equal(t.poll?.route, '');
  assert.equal(t.poll?.status, '');
  assert.equal(t.error, undefined);
  assert.match(partial.notice!, /错误路径/);
  const d = makeDraft('configurable-http', base + t.route, partial.upstream!, t);
  assert.throws(() => buildImageConfig(d), /模板/);
  d.t.fields.prompt = 'input.text';
  d.t.images = ['result.url'];
  d.t.poll!.route = '/jobs/{{taskId}}';
  d.t.poll!.status = 'state';
  const { model } = buildImageConfig(d);
  assert.deepEqual(model.template.fixed, { style: 'ink' });
  assert.equal(model.template.poll?.done, 'ok');
  assert.equal(model.template.poll?.interval, 5000);
});

test('完整 URL 可拆分，缺失的可选值自动补齐，不带入其他协议的参数', () => {
  const result = readImageDraft(
    JSON.stringify({
      template: {
        route: base + '/render',
        fields: { prompt: 'text' },
        images: 'outputs[].uri',
        usage: null,
        refs: null,
        headers: null,
      },
    }),
    base + '/render',
  );
  assert.equal(result.base, base);
  assert.equal(result.template.route, '/render');
  assert.deepEqual(result.template.fields, { prompt: 'text' });
  assert.deepEqual(result.template.images, ['outputs[].uri']);
  assert.deepEqual(result.template.usage, {});
  assert(strictTemplate.safeParse(result.template).success);
  assert.throws(
    () =>
      readImageDraft(JSON.stringify({ template: { route: 'https://other.invalid/draw' } }), base),
    /站点/,
  );
});

test('只有站点和模型时保留表单，扁平模板也核对站点', () => {
  const result = readImageDraft(JSON.stringify({ base, upstream: 'art' }), base);
  assert.equal(result.base, base);
  assert.equal(result.upstream, 'art');
  assert.equal(result.template.route, '');
  assert.equal(result.template.fields.prompt, '');
  assert.throws(
    () =>
      readImageDraft(JSON.stringify({ base: 'https://elsewhere.invalid', route: '/draw' }), base),
    /站点/,
  );
});

test('匹配文档示例时只补同一查询的遗漏项', () => {
  const example = exampleDraft();
  const result = readImageDraft(
    JSON.stringify({
      template: {
        route: example.template.route,
        poll: { id: 'vendor.task', status: '', interval: 3000 },
      },
    }),
    page,
  );
  assert.equal(result.template.poll?.status, 'status');
  assert.equal(result.template.poll?.id, 'vendor.task');
  assert.equal(result.template.poll?.interval, 3000);
  assert.equal(result.template.fields.prompt, 'prompt');
  assert.deepEqual(result.template.images, example.template.images);
});

test('参考图缺传输方式时保留已知编辑字段，不能直接保存为本地参考图能力', () => {
  const result = readImageDraft(
    JSON.stringify({
      template: {
        route: '/draw',
        editRoute: '/edit',
        fields: { prompt: 'prompt' },
        images: ['outputs[].url'],
        refs: { path: 'source', max: 2 },
      },
    }),
    'example',
  );
  assert.equal(result.template.editRoute, '/edit');
  assert.equal(result.template.refs.path, 'source');
  assert.equal(result.template.refs.max, 2);
  assert.equal(result.template.refs.mode, 'none');
  assert(!strictTemplate.safeParse(result.template).success);
});
