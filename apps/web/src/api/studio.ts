export async function api(
  path: string,
  data?: unknown,
  method = data ? 'POST' : 'GET',
  idem?: string,
) {
  const form = data instanceof FormData;
  const res = await fetch('/studio/' + path, {
    method,
    headers: {
      'X-Studio': '1',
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
