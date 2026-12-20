import assert from 'node:assert/strict';
import test from 'node:test';
import { documentText } from '../../apps/api/src/modules/models/document.ts';

const link = 'https://docs.example.invalid/reference?item=one%3Atwo';

test('静态文档和已有请求示例的 HTML 只读取原地址，不启动浏览器', async () => {
  for (const [type, source] of [
    ['text/plain', 'POST /image'],
    ['text/markdown', '## POST /image'],
    ['application/json', '{"path":"/image"}'],
    ['text/html', '<main>POST /image</main><script src="/analytics"></script>'],
    ['text/html', '<article>/image</article>'],
  ]) {
    const result = await documentText(
      new URL(link + '#section'),
      async (url) => {
        assert.equal(url, link);
        return { type, body: Buffer.from(source) };
      },
      async () => assert.fail('静态页面不需要渲染'),
    );
    assert.match(result, /\/image/);
    assert.doesNotMatch(result, /analytics/);
  }
});

test('动态文档只下载一次 HTML，保留浏览器路由，网址不依赖站点名称', async () => {
  for (const host of ['docs.example.invalid', 'portal.example.invalid']) {
    const url = new URL('https://' + host + '/guide?variant=fast#/images/create');
    const body = Buffer.from('<div>Loading…</div><script type="module" src="/entry.js"></script>');
    let calls = 0;
    const text = await documentText(
      url,
      async (address) => {
        calls++;
        assert.equal(address, url.origin + '/guide?variant=fast');
        return { type: 'text/html', body };
      },
      async (where, html) => {
        assert.equal(where.href, url.href);
        assert.equal(html, body);
        return 'POST /images/create';
      },
    );
    assert.equal(text, 'POST /images/create');
    assert.equal(calls, 1);
  }
});
