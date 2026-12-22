import { studioFetch } from './access';
export async function api(
  path: string,
  data?: unknown,
  method = data ? 'POST' : 'GET',
  idem?: string,
  target?: { targetRef?: string; signal: AbortSignal },
) {
  const form = data instanceof FormData;
  const res = await studioFetch('/studio/' + path, {
    method,
    signal: target?.signal,
    headers: {
      'X-Studio': '1',
      ...(target?.targetRef ? { 'X-Studio-Target': target.targetRef } : {}),
      ...(form || !data ? {} : { 'Content-Type': 'application/json' }),
      ...(idem ? { 'Idempotency-Key': idem } : {}),
    },
    body: form ? data : JSON.stringify(data),
  });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json.message || '服务异常'), { status: res.status });
  return json;
}
export const src = (id: string, thumb = false) =>
  '/studio/assets/' + id + (thumb ? '/thumb' : '/content');

export function asData(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = reject;
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(file);
  });
}
