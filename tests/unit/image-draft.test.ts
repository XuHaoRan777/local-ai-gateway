import assert from 'node:assert/strict';
import test from 'node:test';
import { preset } from '../../packages/contracts/index.ts';
import { readImageDraft } from '../../apps/api/src/modules/models/image-draft.ts';
import { asyncImageDocument } from '../fixtures/image-config.ts';

const base = 'https://api.example.invalid';
const page = asyncImageDocument.replaceAll('http://mock:9090', base);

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

test('整页文档的提交与轮询可以互相核对时，从示例补全异步草稿', () => {
  for (const raw of [
    '未给出响应 JSON',
    JSON.stringify({ base: base + '/v1', template: preset('OpenAI') }),
  ]) {
    const result = readImageDraft(raw, page);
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
  }
});

test('同一文档也有文件上传示例时保留编辑路径和实际参考图上限', () => {
  const mixed = page + '\nPOST /v1/images/edits multipart/form-data -F "image=@example.png"';
  const draft = readImageDraft('无 JSON', page);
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

test('只有可选公网链接的页面不保留模型写入的固定参考图和错误的内联模式', () => {
  const draft = readImageDraft('无 JSON', page);
  draft.template.refs = { mode: 'inline', path: 'image_urls[]', max: 8, template: '{{base64}}' };
  for (const path of ['image_urls', 'image_urls[0]', 'image_urls[]']) {
    draft.template.fixed[path] = 'https://your-image-url.png';
  }
  const { template } = readImageDraft(JSON.stringify(draft), page);
  assert.equal(template.refs.max, 0);
  assert.deepEqual(template.fixed, { quality: 'medium' });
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
  assert.throws(() => readImageDraft('{"method":"unknown"}', 'example'), /template.method/);
});
