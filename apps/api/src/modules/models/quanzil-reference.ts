import { Fault, requireThat } from '@gateway/ai-core';
import { downloadDocument } from '@api/common/http.ts';

const origin = 'https://docs.quanzil.com';
const missing = '未读到链接选中的接口文档，请核对链接或粘贴正文';

// 一个接口可对应多个模型。目录提供选中条目与接口的对应关系，不能用默认模型代替。
export async function quanzilReference(page: URL, download = downloadDocument) {
  const match = page.pathname.match(/^(\/en)?\/reference(\/.+?)\/?$/);
  const leaf = page.searchParams.get('leaf');
  if (page.origin !== origin || !match || !leaf) return '';

  async function read(path: string) {
    const { type, body } = await download(origin + '/api/docs/public/' + path);
    requireThat(type === 'application/json', missing);
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))?.data;
    } catch {
      throw new Fault(missing);
    }
  }

  const { tree } = (await read('apifox/sidebar')) ?? {};
  const nodes = Array.isArray(tree) ? [...tree] : [];
  for (const node of nodes) {
    if (Array.isArray(node?.children)) nodes.push(...node.children);
    if (Array.isArray(node?.demoLeaves)) nodes.push(...node.demoLeaves);
  }
  const entry = nodes.find((n) => n?.path === match[2] && String(n.apifoxApiId) === leaf);
  const segment = (s: unknown) => typeof s === 'string' && /^[\w-]+$/.test(s);
  requireThat(entry && segment(entry.platform) && segment(entry.opId), missing);

  const locale = match[1] ? 'en-US' : 'zh-CN';
  const id = encodeURIComponent(leaf);
  const [op, details] = await Promise.all([
    read(
      `specs/platform/${entry.platform}/op/${entry.opId}?view=d16-v2&locale=${locale}&leaf=${id}`,
    ),
    read('apifox/leaves?keys=' + id),
  ]);
  const selected = details?.[leaf];
  requireThat(
    selected &&
      op?.path === entry.path &&
      op.method &&
      op.method === entry.method &&
      typeof op.baseUrl === 'string' &&
      op.baseUrl &&
      (selected.requestBody || selected.requestExamples),
    missing,
  );

  const translated = selected['x-i18n']?.[locale];
  return [
    translated?.summary || selected.summary,
    op.method + ' ' + op.baseUrl.replace(/\/$/, '') + op.path,
    translated?.description || selected.description,
    JSON.stringify(
      {
        security: op.security,
        parameters: op.parameters,
        requestBody: selected.requestBody,
        requestExamples: selected.requestExamples,
        responses: selected.responses ?? op.responses,
      },
      null,
      2,
    ),
  ].join('\n');
}
