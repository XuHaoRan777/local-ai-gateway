import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { extractAuth } from '../../apps/web/src/features/settings/modelConfig.ts';
import { previousImageConfig } from '../fixtures/image-config.ts';
import {
  importImageConfig,
  buildImageConfig,
  editImage,
  makeDraft,
  startImage,
} from '../../apps/web/src/features/settings/imageConfig.ts';
import { model, connection } from '../../packages/contracts/index.ts';
import { plan, normalize, results } from '../../packages/ai-core/src/index.ts';

test('生成草稿能保留纯 Base64 占位字符串和按字面发送的固定参数', () => {
  const t = startImage().t;
  t.refs = { mode: 'inline', max: 1, path: 'image', template: '{{base64}}' };
  t.fixed.style = '[watercolor]';
  const draft = makeDraft('configurable-http', 'https://vendor.example/images', 'sample', t);
  const saved = buildImageConfig(draft).model.template;
  assert.deepEqual(saved.refs, t.refs);
  assert.deepEqual(saved.fixed, t.fixed);
});

test('旧模型标为自定义认证却无模板头时，直接调用和打开编辑都恢复协议认证', () => {
  for (const protocol of ['OpenAI', 'configurable-http', 'Gemini'] as const) {
    const draft = startImage(protocol);
    draft.upstream = 'sample';
    if (protocol === 'configurable-http') draft.url = 'https://vendor.example/v1/images/generations';
    const config = buildImageConfig(draft);
    const id = randomUUID();
    const c = connection.parse({ ...config.connection, auth: 'custom', id });
    const m = model.parse({ ...config.model, connection: id });
    const expected =
      protocol === 'Gemini' ? { 'x-goog-api-key': 'example' } : { Authorization: 'Bearer example' };
    assert.deepEqual(
      plan(c, m, 'example', normalize(m, { model: m.alias, prompt: 'test' })).headers,
      expected,
    );
    const edited = buildImageConfig(editImage(c, m), c);
    assert.equal(edited.connection.auth, config.connection.auth);
  }
});

test('表单编辑和自定义认证头往返不引入第二个认证头或重复的前缀', () => {
  for (const p of ['OpenAI', 'Gemini', 'Seedream', 'Qwen Image', 'configurable-http'] as const) {
    const d = startImage(p);
    d.upstream = 'sample';
    if (p === 'configurable-http') {
      d.url = 'https://provider.example/route';
      d.headers = [{ label: 'X-Auth-Token', value: 'Token {{apiKey}}' }];
    }
    const cfg = buildImageConfig(d);
    const id = randomUUID();
    const c = connection.parse({ ...cfg.connection, id });
    const m = model.parse({ ...cfg.model, connection: id });
    const reloaded = buildImageConfig(editImage(c, m), c);
    assert.deepEqual(reloaded.connection, c);
    assert.deepEqual({ ...reloaded.model, connection: id }, m);
    const req = plan(c, m, 'placeholder', normalize(m, { model: m.alias, prompt: 'text' }));
    assert.equal(Object.keys(req.headers).length, 1);
    if (p === 'configurable-http')
      assert.deepEqual(req.headers, { 'X-Auth-Token': 'Token placeholder' });
    if (p === 'Gemini')
      assert.equal(
        req.url,
        'https://generativelanguage.googleapis.com/v1beta/models/sample:generateContent',
      );
  }
});

test('原生模板覆盖同名认证头时，合并编辑保留实际前缀和请求头大小写', () => {
  const config = buildImageConfig(importImageConfig(JSON.stringify(previousImageConfig)));
  const id = randomUUID();
  for (const [auth, header] of [
    ['bearer', 'Authorization'],
    ['bearer', 'authorization'],
    ['x-api-key', 'X-Api-Key'],
    ['x-goog-api-key', 'x-goog-api-key'],
  ]) {
    const c = connection.parse({ ...config.connection, auth, id });
    const m = model.parse({ ...config.model, connection: id });
    m.template.headers = { [header]: 'Token {{apiKey}}' };
    const saved = buildImageConfig(editImage(c, m), c);
    const next = model.parse({ ...saved.model, connection: id });
    const req = plan(
      saved.connection,
      next,
      'sample',
      normalize(next, { model: next.alias, prompt: 'text' }),
    );
    assert.deepEqual(req.headers, { [header]: 'Token sample' });
  }
});

test('改模型名称时保留原厂商标签及并发设置', () => {
  const config = buildImageConfig(importImageConfig(JSON.stringify(previousImageConfig)));
  const id = randomUUID();
  const c = connection.parse({ ...config.connection, id, name: '独立厂商', timeout: 415, parallel: 3 });
  const m = model.parse({ ...config.model, connection: id });
  const draft = editImage(c, m);
  draft.name = '常用生图';
  const saved = buildImageConfig(draft, c);
  assert.deepEqual(saved.connection, c);
  assert.equal(saved.model.name, '常用生图');
});

test('旧 Google 内联参考图和禁用数量与模型路径一致', () => {
  const cfg = importImageConfig(
    JSON.stringify({
      request: {
        url: 'https://provider.example/v1beta/models/gemini-demo:generateContent',
        headers: { 'x-goog-api-key': '{{apiKey}}' },
        body: {
          prompt: { path: 'contents[0].parts[0].text' },
          quantity: { enabled: false, path: 'candidateCount', max: 3 },
          referenceImages: {
            mode: 'inlineBase64',
            maxCount: 16,
            path: 'contents[0].parts[]',
            template: { inlineData: { mimeType: '{{mimeType}}', data: '{{base64}}' } },
          },
          extra: [{ path: 'generationConfig.responseModalities', value: ['IMAGE'] }],
        },
      },
      response: { images: { type: 'base64', dataPath: 'candidates[].content.parts[].inlineData.data' } },
    }),
  );
  assert.equal(cfg.upstream, 'gemini-demo');
  cfg.upstream = 'changed';
  const next = buildImageConfig(cfg);
  const id = randomUUID();
  const c = connection.parse({ ...next.connection, id });
  const m = model.parse({ ...next.model, connection: id });
  const v = normalize(m, { model: m.alias, prompt: 'text', referenceAssetIds: [randomUUID()] });
  const req = plan(c, m, 'placeholder', v, [{ mime: 'image/png', data: 'sample' }]);
  assert.equal(req.url, 'https://provider.example/v1beta/models/changed:generateContent');
  assert.deepEqual(req.headers, { 'x-goog-api-key': 'placeholder' });
  assert.deepEqual(req.body, {
    generationConfig: { responseModalities: ['IMAGE'] },
    contents: [{ parts: [{ text: 'text' }, { inlineData: { mimeType: 'image/png', data: 'sample' } }] }],
  });
});

test('只接收同站点、同认证的轮询地址', () => {
  const config = {
    ...previousImageConfig,
    polling: {
      request: {
        url: 'https://api.apiyi.com/task/{{taskId}}',
        method: 'GET',
        headers: previousImageConfig.request.headers,
      },
      taskIdPath: 'id',
      statusPath: 'status',
      successValue: 'ok',
      failureValue: 'failed',
      timeoutMs: 60000,
    },
  };
  const cfg = buildImageConfig(importImageConfig(JSON.stringify(config)));
  assert.equal(cfg.model.template.poll?.route, '/task/{{taskId}}');
  assert.equal(cfg.model.template.poll?.timeout, 60);
  config.polling.request.url = 'https://other.example/task/{{taskId}}';
  assert.throws(() => importImageConfig(JSON.stringify(config)), /相同站点/);
});

test('旧工作台配置完整保留模型、认证、选项映射和图片路径', () => {
  const draft = importImageConfig(JSON.stringify(previousImageConfig));
  const cfg = buildImageConfig(draft);
  const id = randomUUID();
  const c = connection.parse({ ...cfg.connection, id });
  const m = model.parse({ ...cfg.model, connection: id });
  const req = plan(c, m, 'placeholder', normalize(m, { model: m.alias, prompt: 'text' }));
  assert.equal(req.url, previousImageConfig.request.url);
  assert.deepEqual(req.headers, { Authorization: 'Bearer placeholder' });
  assert.deepEqual(req.body, {
    prompt: 'text',
    model: 'gpt-image-2.5-flare',
    quality: 'auto',
    output_format: 'png',
    n: 1,
  });
  assert.equal(m.template.refs.max, 0);
  assert.throws(() => normalize(m, { model: m.alias, prompt: 'text', count: 2 }));
  const input = normalize(m, {
    model: m.alias,
    prompt: 'text',
    resolution: '2k',
    aspectRatio: '9:16 4K',
  });
  assert.deepEqual(plan(c, m, 'placeholder', input).body, {
    ...req.body,
    size: '2160x3840',
    quality: 'high',
  });
  assert.deepEqual(
    results(m.template, {
      data: [{ b64_json: 'image' }],
      usage: { total_tokens: 9, input_tokens: 0, output_tokens: 9 },
    }),
    { images: ['image'], usage: { total: 9, input: 0, output: 9 } },
  );
});

test('旧配置不接受明文凭据、路径歧义和隐式跨域', () => {
  const src = JSON.stringify(previousImageConfig);
  for (const value of [
    src.replace('Bearer {{apiKey}}', 'private'),
    src.replace('images/generations', 'images/generations?key=test'),
    src.replace('output_format', 'model'),
    src.replace('application/json', 'text/html'),
  ]) {
    assert.throws(() => buildImageConfig(importImageConfig(value)));
  }
});

test('新模型自动避开重复别名，明确指定的别名原样保留，站点按域名区分', () => {
  const draft = startImage();
  draft.upstream = 'example';
  const used = [{ alias: 'example' }, { alias: 'example-2' }];
  const created = buildImageConfig(draft, undefined, used);
  assert.equal(created.model.alias, 'example-3');
  assert.equal(created.connection.vendor, 'OpenAI');
  draft.url = 'https://vendor.example/images';
  draft.alias = 'example';
  const edited = buildImageConfig(draft, created.connection, used);
  assert.equal(edited.model.alias, 'example');
  assert.equal(edited.connection.vendor, '自定义');
  assert.equal(edited.connection.name, 'vendor.example');
});

test('旧模板可从额外参数或 URL 取模型名，不需要模型参数的模板不注入 model', () => {
  const draft = startImage();
  draft.extra.push({ label: 'model', value: 'example' });
  const fixed = buildImageConfig(draft);
  assert.equal(fixed.model.upstream, 'example');
  assert.equal(fixed.model.template.fixed.model, undefined);
  const url = startImage('Gemini');
  url.url = url.url.replace('{{model}}', 'gemini-demo');
  assert.equal(buildImageConfig(url).model.upstream, 'gemini-demo');
  const draft2 = importImageConfig(
    JSON.stringify({
      name: '绘图',
      httpConfig: {
        ...previousImageConfig,
        request: { ...previousImageConfig.request, body: { prompt: { path: 'prompt' } } },
      },
    }),
  );
  const cfg = buildImageConfig(draft2);
  const m = model.parse({ ...cfg.model, connection: randomUUID() });
  assert.equal(m.name, '绘图');
  assert.deepEqual(
    plan(cfg.connection, m, 'test', normalize(m, { model: m.alias, prompt: 'sample' })).body,
    { prompt: 'sample' },
  );
  assert.throws(() => buildImageConfig(startImage()), /模型快照/);
});

test('编辑和复制带前缀的旧站点保留生成和参考图的实际地址', () => {
  const config = buildImageConfig({ ...startImage(), upstream: 'example' });
  const id = randomUUID();
  const c = connection.parse({ ...config.connection, id, base: 'https://provider.example/api/' });
  const m = model.parse({ ...config.model, connection: id });
  for (const existing of [c, { ...c, id: undefined }]) {
    const saved = buildImageConfig(editImage(c, m), existing);
    assert.equal(saved.connection.id, existing.id);
    const next = model.parse({ ...saved.model, connection: id });
    const req = plan(
      saved.connection,
      next,
      'test',
      normalize(next, { model: next.alias, prompt: 'sample', referenceAssetIds: [randomUUID()] }),
      [{ mime: 'image/png', data: 'sample' }],
    );
    assert.equal(req.url, 'https://provider.example/api/v1/images/edits');
    assert.equal(saved.model.template.route, '/v1/images/generations');
  }
});

test('旧免认证模板只改名时，标准头和自定义头都沿用免认证并保留模板', () => {
  const id = randomUUID();
  const cfg = buildImageConfig({ ...startImage(), upstream: 'sample' });
  const c = connection.parse({ ...cfg.connection, id, auth: 'none' });
  for (const [name, value] of [
    ['Authorization', 'Bearer {{apiKey}}'],
    ['X-Access', '{{apiKey}}'],
  ]) {
    const headers = { [name]: value };
    const m = model.parse({
      ...cfg.model,
      connection: id,
      template: { ...cfg.model.template, headers },
    });
    const draft = editImage(c, m);
    draft.name = '改名';
    const saved = buildImageConfig(draft, c);
    assert.equal(saved.connection.auth, 'none');
    assert.deepEqual(saved.model.template.headers, headers);
    const textHeaders = { ...headers };
    assert.equal(extractAuth(textHeaders, c, false, 'bearer'), 'none');
    assert.deepEqual(textHeaders, headers);
    const withNewKey = buildImageConfig(draft, c, [], true);
    assert.equal(withNewKey.connection.auth, name === 'Authorization' ? 'bearer' : 'custom');
  }
});
