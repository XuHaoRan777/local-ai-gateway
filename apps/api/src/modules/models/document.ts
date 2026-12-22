import { access } from '../projects/grants.ts';
import { z } from 'zod';
import { Fault, requireThat } from '@gateway/ai-core';
import { downloadDocument, target } from '@api/common/http.ts';
import { safe } from '@api/common/sensitive.ts';
import { decrypt, q } from '@api/database/db.ts';
import { renderDocument } from './render-document.ts';

const input = z.strictObject({ url: z.string().trim().min(1).max(2048) });
const entities: Record<string, string> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
};

// Extract static text only. Never run page code, render markup or fetch linked resources.
function htmlText(html: string) {
  const tags = /<!--|<(\/?)([a-z][\w:-]*)(?:\s[^<>]*)?\/?>|<![^<>]*>/gi;
  const parts: string[] = [];
  let cursor = 0;
  for (let match; (match = tags.exec(html));) {
    parts.push(html.slice(cursor, match.index));
    const tag = match[2]?.toLowerCase();
    if (match[0] === '<!--') {
      const end = html.indexOf('-->', tags.lastIndex);
      tags.lastIndex = end < 0 ? html.length : end + 3;
    } else if (
      !match[1] &&
      ['head', 'script', 'style', 'noscript', 'svg', 'template'].includes(tag)
    ) {
      const close = new RegExp('</' + tag + '\\s*>', 'gi');
      close.lastIndex = tags.lastIndex;
      tags.lastIndex = close.test(html) ? close.lastIndex : html.length;
    } else if (
      ['p', 'div', 'li', 'br', 'tr', 'pre', 'section', 'article', 'h1', 'h2', 'h3', 'h4'].includes(
        tag,
      )
    ) {
      parts.push('\n');
    } else if (tag === 'td' || tag === 'th') parts.push(' ');
    cursor = tags.lastIndex;
  }
  parts.push(html.slice(cursor));
  return parts
    .join('')
    .replace(/&(amp|quot|apos|lt|gt|nbsp|#\d{1,7}|#x[\da-f]{1,6});/gi, (raw, name: string) => {
      if (name[0] !== '#') return entities[name.toLowerCase()];
      const code = Number(name.slice(1).replace(/^x/i, '0x'));
      return code <= 0x10ffff ? String.fromCodePoint(code) : raw;
    })
    .replace(/\n\s*\n/g, '\n');
}

// 只处理文档中的示例值。网址、模型输出和保存的配置仍按原规则检查。
function normalizeDocumentExamples(text: string) {
  const cleaned = text
    .replace(
      /(?:\bBearer[ \t]+|(\bapi[_-]?key["']?[ \t]*[:=][ \t]*["']?))(?:<[^<>\r\n]{1,100}>|sk-xxx|sk-your-api-key|your_api_key|\{\{apiKey\}\})(?=$|[\s"'`,;）。，)\]}])/gi,
      (_, assignment?: string) => (assignment ?? 'Bearer ') + '{{apiKey}}',
    )
    .replace(
      /data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]{0,32}(?:\.{3}|…)(?=$|[\s"'`,;）。，)\]}])/gi,
      '[Base64 图片示例]',
    );
  requireThat(
    Math.max(text.length, cleaned.length) <= 32000,
    '文档正文超过 32000 字，请粘贴需要的部分',
  );
  return cleaned;
}

// 登录后的整页文字可能包含账号栏、示例请求和临时图片链接。只改发给助手的副本。
export async function prepareDraftDocument(text: string) {
  const mask = '{{apiKey}}';
  const saved = await q('select id,secret from connections where secret is not null');
  const keys = saved
    .map(({ id, secret }) => decrypt(secret, id))
    .sort((a, b) => b.length - a.length);
  for (const key of keys) if (key) text = text.replaceAll(key, mask);

  return text
    .replace(/^[ \t]*[\w.+-]+@[\w.-]+\.[a-z]{2,}[ \t]*$/gim, '[已省略邮箱]')
    .replace(
      /-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)/g,
      mask,
    )
    .replace(
      /\b((?:set-)?cookie["']?[ \t]*[:=][ \t]*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\r\n]*)/gi,
      '$1"[已省略]"',
    )
    .replace(/data:image\/[^\s"'`<>)]+/gi, '[Base64 图片示例]')
    .replace(/(\bb64_json["']?\s*:\s*["']?)[a-z0-9+/=_-]{32,}/gi, '$1[Base64 图片示例]')
    .replace(
      /([?&](?:key|api[_-]?key|token|access_token|sig|signature|x-amz-signature)=)[^&\s"'`<>]*/gi,
      '$1[已省略]',
    )
    .replace(
      /(\b(?:authorization|api[ _-]?key|secret|password|access[ _-]?token|token)["']?[ \t]*[:=][ \t]*)(?:(Bearer|Basic|Token)[ \t]+)?("(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s"'`,;]+)/gi,
      (_, prefix: string, scheme: string | undefined, value: string) => {
        const quote = /^["']/.test(value) ? value[0] : '';
        const auth = scheme ?? /^["'](Bearer|Basic|Token)\s/i.exec(value)?.[1];
        return prefix + quote + (auth ? auth + ' ' : '') + mask + quote;
      },
    )
    .replace(/\bBearer[ \t]+[^\s"'`,;]+/gi, 'Bearer ' + mask)
    .replace(/\b(?:sk-|AIza|ig_)[\w-]{10,}/gi, mask);
}

export async function documentText(
  page: URL,
  download = downloadDocument,
  render = renderDocument,
) {
  const { type, body } = await download(page.href.split('#', 1)[0]);
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    throw new Fault('请提供 UTF-8 文档，或直接粘贴正文');
  }
  if (type !== 'text/html') return source;
  const text = htmlText(source).trim();
  if (
    !/<script\b/i.test(source) ||
    (!page.search &&
      !page.hash.startsWith('#/') &&
      /\b(?:GET|POST|PUT|PATCH|DELETE)\s+(?:https?:\/\/|\/)|\bcurl\s|requestBody/i.test(text))
  )
    return text;
  return render(page, body);
}

const credentials =
  /^(?:api[_-]?key|key|(?:(?:access|refresh|id)[_-]?)?token|authorization|secret|password|sig|(?:x-(?:amz|goog)-)?signature)$/i;

export async function readDocument(raw: unknown) {
  // 由 URL 编码空格，保留站点选页所需的查询串。页内锚点不属于 HTTP 请求。
  const link = input.parse(raw).url;
  const page = target(link.split('#', 1)[0]);
  page.hash = new URL(link).hash;
  const url = page.href;
  let decoded: string;
  try {
    decoded = decodeURIComponent(url);
  } catch {
    throw new Fault('文档地址编码无效');
  }
  // 浏览器可以读取哈希路由里的参数，和主查询一样检查凭据。
  const hash = decodeURIComponent(page.hash.slice(1));
  const hashNames = hash
    .split(/[?&]/)
    .filter((s) => s.includes('='))
    .map((s) => s.split('=', 1)[0]);
  requireThat(
    ![...page.searchParams.keys(), ...hashNames].some((name) => credentials.test(name)),
    '文档链接中含有密钥、令牌或签名参数，请使用公开链接或粘贴正文',
  );
  await safe(url);
  if (decoded !== url) await safe(decoded);
  access();
  const text = normalizeDocumentExamples((await documentText(page)).trim());
  requireThat(text && !text.includes('\0'), '未读到正文，请粘贴文档内容');
  await safe(text);
  return { text };
}
