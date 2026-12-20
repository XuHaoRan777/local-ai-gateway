import { z } from 'zod';
import { Fault, requireThat } from '@gateway/ai-core';
import { downloadDocument } from '@api/common/http.ts';
import { safe } from '@api/common/sensitive.ts';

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
export function normalizeDocumentExamples(text: string) {
  const cleaned = text
    .replace(
      /(?:\bBearer[ \t]+|(\bapi[_-]?key["']?[ \t]*[:=][ \t]*["']?))(?:<token>|sk-xxx|sk-your-api-key|your_api_key|\{\{apiKey\}\})(?=$|[\s"'`,;）。，)\]}])/gi,
      (_, assignment?: string) => (assignment ?? 'Bearer ') + '{{apiKey}}',
    )
    .replace(
      /data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]{0,32}(?:\.{3}|…)(?=$|[\s"'`,;）。，)\]}])/gi,
      '[Base64 图片示例]',
    );
  requireThat(Math.max(text.length, cleaned.length) <= 32000, '文档正文超过 32000 字，请粘贴需要的部分');
  return cleaned;
}

export async function readDocument(raw: unknown) {
  const { url } = input.parse(raw);
  requireThat(!/[?#\\\s]/.test(url), '文档地址请勿附带查询参数、片段或空格');
  let decoded: string;
  try {
    decoded = decodeURIComponent(url);
  } catch {
    throw new Fault('文档地址编码无效');
  }
  await safe(url);
  if (decoded !== url) await safe(decoded);
  const { type, body } = await downloadDocument(url);
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    throw new Fault('请提供 UTF-8 文档，或直接粘贴正文');
  }
  const text = normalizeDocumentExamples((type === 'text/html' ? htmlText(source) : source).trim());
  requireThat(text && !text.includes('\0'), '没有可用的静态正文，请粘贴文档内容');
  await safe(text);
  return { text };
}
