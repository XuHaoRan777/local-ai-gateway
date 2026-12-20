import assert from 'node:assert/strict';
import test from 'node:test';
import { documentText } from '../../apps/api/src/modules/models/document.ts';
import { quanzilReference } from '../../apps/api/src/modules/models/quanzil-reference.ts';

const origin = 'https://docs.quanzil.com';
const base = origin + '/api/docs/public/';
const link = origin + '/en/reference/v1/images/generations?leaf=c%3A1793871933171';
const leaf = 'c:1793871933171';
const entry = {
  apifoxApiId: leaf,
  method: 'POST',
  platform: 'v1',
  opId: 'post-v1-images-generations',
  path: '/v1/images/generations',
};
const op = {
  method: 'POST',
  path: entry.path,
  baseUrl: 'https://quanzil.com/',
  summary: '其他模型',
  requestBody: { example: { model: 'other-model' } },
  security: [{ bearer: [] }],
  responses: [{ status: '200', example: { data: [{ b64_json: '...' }] } }],
};
const selected = {
  summary: '创建图片',
  'x-i18n': { 'en-US': { summary: 'Create image' } },
  requestBody: { contentType: 'application/json', required: ['model', 'prompt'] },
  requestExamples: [{ value: { model: 'gpt-image-2.6-flare', prompt: 'sample' } }],
};

function fixture(node = entry, operation: unknown = op, details: unknown = { [leaf]: selected }) {
  const urls: string[] = [];
  const download = async (url: string) => {
    urls.push(url);
    assert(url.startsWith(base));
    const path = url.slice(base.length);
    const data =
      path === 'apifox/sidebar'
        ? { tree: [{ children: [{ demoLeaves: [{ ...entry, apifoxApiId: 'other' }, node] }] }] }
        : path === 'apifox/leaves?keys=c%3A1793871933171'
          ? details
          : operation;
    return { type: 'application/json', body: Buffer.from(JSON.stringify({ data })) };
  };
  return { urls, download };
}

test('同一路径有不同模型时按 leaf 保留选中条目的请求示例、接口地址与响应', async () => {
  const { urls, download } = fixture();
  const text = await quanzilReference(new URL(link + '&lang=en#response'), download);
  assert.deepEqual(urls, [
    base + 'apifox/sidebar',
    base +
      'specs/platform/v1/op/post-v1-images-generations?view=d16-v2&locale=en-US&leaf=c%3A1793871933171',
    base + 'apifox/leaves?keys=c%3A1793871933171',
  ]);
  for (const key of [
    'Create image',
    'POST https://quanzil.com/v1/images/generations',
    'gpt-image-2.6-flare',
    'prompt',
    'b64_json',
    'bearer',
  ])
    assert(text.includes(key));
  assert.doesNotMatch(text, /其他模型|other-model/);
});

test('页面有占位文字时也读取所选条目，普通静态页面保留正文', async () => {
  const { download } = fixture();
  const html = {
    type: 'text/html',
    body: Buffer.from('<div>Loading… other-model</div><script src="app.js"></script>'),
  };
  const text = await documentText(new URL(link), async (url) =>
    url === link ? html : download(url),
  );
  assert.match(text, /gpt-image-2.6-flare/);
  assert.doesNotMatch(text, /Loading|other-model/);
  const other = new URL(link.replace('quanzil.com', 'quanzil.com.example'));
  const body = await documentText(other, async (url) => {
    assert.equal(url, other.href);
    return html;
  });
  assert.equal(body.trim(), 'Loading… other-model');
});

test('其他站点和非接口链接不触发附加读取，条目不匹配时不回退到默认模型', async () => {
  const { urls, download } = fixture();
  for (const url of [
    link.replace('quanzil.com', 'quanzil.com.example'),
    link.replace('reference', 'tutorials'),
    link.split('?')[0],
  ]) {
    assert.equal(await quanzilReference(new URL(url), download), '');
  }
  assert.deepEqual(urls, []);
  for (const bad of [
    fixture({ ...entry, path: '/wrong' }),
    fixture({ ...entry, opId: '../other' }),
  ]) {
    await assert.rejects(quanzilReference(new URL(link), bad.download), /选中/);
    assert.deepEqual(bad.urls, [base + 'apifox/sidebar']);
  }
  for (const bad of [fixture(entry, { ...op, path: '/wrong' }), fixture(entry, op, {})]) {
    await assert.rejects(quanzilReference(new URL(link), bad.download), /选中/);
  }
});
