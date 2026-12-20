import { chromium } from 'playwright-core';
import limit from 'p-limit';
import { Fault } from '@gateway/ai-core';
import { downloadDocument } from '@api/common/http.ts';

const render = limit(1);
const resources = new Set(['script', 'stylesheet', 'xhr', 'fetch']);

// 浏览器没有直连网络的通道。首屏使用已下载的 HTML，子请求由网关重新发起，
// 不转发页面设置的 Cookie、认证头或请求体。
export function renderDocument(url: URL, html: Buffer) {
  return render(async () => {
    const browser = await chromium.launch({
      ...(process.platform === 'linux'
        ? { executablePath: '/usr/bin/chromium' }
        : { channel: 'chrome' }),
      timeout: 10000,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: '/tmp' },
      args: [
        '--proxy-server=http://127.0.0.1:1',
        '--proxy-bypass-list=<-loopback>',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--disable-quic',
      ],
    });
    const stop = new AbortController();
    const timer = setTimeout(() => {
      stop.abort();
      void browser.close().catch(() => {});
    }, 20000);
    try {
      const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
      const page = await context.newPage();
      let first = true,
        count = 0,
        bytes = 0;
      await context.routeWebSocket('**/*', (socket) => socket.close());
      await context.route('**/*', async (route) => {
        try {
          const req = route.request();
          const dest = new URL(req.url());
          if (
            dest.origin !== url.origin ||
            req.method() !== 'GET' ||
            req.frame() !== page.mainFrame()
          )
            return await route.abort();
          if (first && req.isNavigationRequest() && dest.href === url.href.split('#', 1)[0]) {
            first = false;
            return await route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
          }
          if (!resources.has(req.resourceType()) || ++count > 64 || bytes > 16 * 1024 * 1024)
            return await route.abort();
          const { type, body } = await downloadDocument(dest.href, stop.signal);
          bytes += body.length;
          if (bytes > 16 * 1024 * 1024) return await route.abort();
          await route.fulfill({ contentType: type, body });
        } catch {
          await route.abort().catch(() => {});
        }
      });
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 14000 });
      await page.waitForLoadState('networkidle', { timeout: 4500 }).catch(() => {});
      // 展开原生折叠段落以及 JSON 示例中的折叠节点，保留响应对象内的字段。
      await page.evaluate(() => {
        for (const el of document.querySelectorAll('details')) el.open = true;
        for (const el of document.querySelectorAll<HTMLElement>('span,button[type="button"]')) {
          if (el.childElementCount || !/^(▶|▸)$/.test(el.innerText.trim())) continue;
          const label = el.parentElement?.innerText ?? '';
          if (
            label.length < 100 &&
            /\d+\s*(keys?|items?|个字段|项)/i.test(label) &&
            !el.closest('a,form')
          )
            el.click();
        }
      });
      let last = '',
        stable = 0;
      for (let i = 0; i < 22; i++) {
        const text = await page.evaluate(() => {
          const main = document.querySelector<HTMLElement>(
            'main, [role="main"], article, .markdown-body',
          );
          return (main && main.innerText.trim().length > 100 ? main : document.body).innerText
            .trim()
            .slice(0, 32001);
        });
        stable = text === last ? stable + 1 : 0;
        last = text;
        if (stable >= 3 && text && !/^(?:loading|加载中|正在加载)[\s.…]*$/i.test(text)) return text;
        await page.waitForTimeout(300);
      }
      throw new Fault('未读到稳定的文档正文，请粘贴文档内容');
    } finally {
      clearTimeout(timer);
      stop.abort();
      await browser.close().catch(() => {});
    }
  }).catch((error) => {
    if (error instanceof Fault) throw error;
    throw new Fault('动态页面加载失败或超时，请粘贴文档正文');
  });
}
