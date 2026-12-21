import { connection, type Connection, type Model } from '@gateway/contracts';
import { qwenFileMode, qwenFileProtocol, qwenFileRoute } from '@gateway/contracts/qwen-file';
import { qwenAudio } from '@gateway/contracts/qwen-audio';
import { modelAuth } from '@gateway/contracts/presets';
import { asrProtocol, purposeOf, specs, providers, vendors, type Protocol } from '@gateway/contracts/catalog';

export type SavedModel = Model & { endpoint: Connection & { mask: string } };
export const shownProtocol = (m: SavedModel) =>
  qwenFileMode(m, m.endpoint) === 'native' ? qwenFileProtocol : m.protocol;
export const protocolLabel = (p: Protocol) =>
  p === qwenFileProtocol ? '阿里百炼 · 文件转写' :
  p === 'Gemini' ? 'Gemini · Nano Banana' : p === 'Seedream' ? '豆包 Seedream' : p;

export function snapshot({ endpoint, ...model }: SavedModel) {
  return { connection: connection.strip().parse(endpoint), model };
}
export const enabled = (m: SavedModel) => m.enabled && m.endpoint.enabled;
export const firstModel = (models: SavedModel[], p: Protocol) =>
  p !== asrProtocol && !models.some((m) => purposeOf(m) === purposeOf({ protocol: p }));

export function presetBase(protocol: Protocol) {
  const vendor = vendors.find((v) => providers[v].protocols.includes(protocol));
  return vendor ? providers[vendor].base : '';
}

// Keep the old usage label on the same site. New models are grouped by provider or hostname.
export function providerLabel(base: string, existing?: Connection) {
  const { origin, hostname } = new URL(base);
  if (existing && new URL(existing.base).origin === origin)
    return { name: existing.name, vendor: existing.vendor };
  const vendor = vendors.find((v) => providers[v].base === origin) ?? '自定义';
  return { name: hostname.slice(0, 100), vendor };
}

export function fullUrl(base: string, route: string) {
  return route ? base.replace(/\/$/, '') + route : base;
}

export function qwenFormUrl(protocol: Protocol, upstream: string, raw: string) {
  if (protocol === qwenFileProtocol) {
    const url = raw.trim();
    if (!url) return '';
    const full = url.includes('://') ? url : 'https://' + url;
    return /^https?:\/\/[^/?#\s\\]+(?:\/api\/v1)?\/?$/.test(full)
      ? full.replace(/(?:\/api\/v1)?\/?$/, '') + qwenFileRoute : full;
  }
  if (protocol === asrProtocol) {
    const url = raw.trim().replace(/^https:/, 'wss:');
    const full = url.includes('://') ? url : 'wss://' + url;
    return URL.canParse(full) && new URL(full).pathname === '/' && !/[?#]/.test(full)
      ? full.replace(/\/$/, '') + specs[protocol].route : url;
  }
  const audio = qwenAudio(protocol);
  if (!audio) return raw;
  const live = protocol === 'Qwen Omni Realtime';
  let url = raw.trim();
  if (live) {
    // 官方示例带 ?model=...，实际连接只按模型栏生成一次查询参数。
    url = url.replace(/^wss:\/\//i, 'https://').replace(/\?model=[\w.-]+$/, '');
  }
  const bare = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^?#\s\\]*)?$/i.test(url);
  const endpoint = audio.endpoint(upstream, bare ? 'https://' + url : url);
  return live ? endpoint.replace(/^https:\/\//, 'wss://') : endpoint;
}

export function modelUrl(row: SavedModel) {
  return qwenFormUrl(row.protocol, row.upstream, fullUrl(row.endpoint.base, row.template.route));
}

export function splitEndpoint(raw: string, existing?: Connection) {
  const match = /^(https?:\/\/[^/?#\s\\]+)(\/[^?#\s\\]*)?$/.exec(raw.trim());
  if (!match || match[1].includes('@')) throw new Error('请填完整请求地址，不含账号、查询参数或片段');
  const url = new URL(match[1]);
  // Preserve a pre-existing base path so edit and polling routes keep pointing to the same URLs.
  if (existing) {
    if (raw.trim() === existing.base) return { base: existing.base, route: '' };
    const prefix = existing.base.replace(/\/$/, '');
    if (raw.trim().startsWith(prefix + '/'))
      return { base: existing.base, route: raw.trim().slice(prefix.length) };
  }
  return { base: url.origin, route: match[2] || '' };
}

export function modelHeaders(c: Connection, m: Model) {
  const headers = { ...m.template.headers };
  const auth = modelAuth(c.auth, m);
  const name = auth === 'bearer' ? 'Authorization' : auth.startsWith('x-') ? auth : '';
  if (name && !Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase()))
    headers[name] = auth === 'bearer' ? 'Bearer {{apiKey}}' : '{{apiKey}}';
  return headers;
}

// A header is represented once, either by a standard credential or by the template itself.
export function extractAuth(
  headers: Record<string, string>,
  current: Connection | undefined,
  enteredKey: boolean,
  fallback: Connection['auth'] = 'none',
): Connection['auth'] {
  // A dormant credential and a placeholder can coexist in old anonymous models.
  // Leave both the mode and the header template intact until a new key is entered.
  if (current?.auth === 'none' && !enteredKey) return 'none';
  for (const [k, v] of Object.entries(headers)) {
    const id = k.toLowerCase();
    if (id === 'authorization' && v === 'Bearer {{apiKey}}') {
      delete headers[k];
      return 'bearer';
    }
    if ((id === 'x-goog-api-key' || id === 'x-api-key') && v === '{{apiKey}}') {
      delete headers[k];
      return id;
    }
  }
  return Object.values(headers).some((v) => v.includes('{{apiKey}}')) ? 'custom' : fallback;
}

export function stableAlias(
  value: string,
  upstream: string,
  models: readonly Pick<Model, 'alias'>[] = [],
) {
  const alias =
    value.trim() ||
    upstream
      .replace(/[^A-Za-z0-9_.-]/g, '-')
      .replace(/^[^a-zA-Z0-9]+/, '')
      .slice(0, 80);
  if (!/^[a-zA-Z0-9][-a-zA-Z0-9_.]{0,79}$/.test(alias))
    throw new Error('请在高级设置填写英文或数字开头的稳定别名');
  if (value.trim()) return alias;
  const used = new Set(models.map((m) => m.alias));
  let candidate = alias;
  for (let n = 2; used.has(candidate); n++) {
    const suffix = '-' + n;
    candidate = alias.slice(0, 80 - suffix.length) + suffix;
  }
  return candidate;
}
