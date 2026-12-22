export function studioFetch(path: string, init: RequestInit = {}) {
  if (!path.startsWith('/studio/')) throw new Error('工作台路径无效');
  const headers = new Headers(init.headers);
  headers.set('X-Studio', '1');
  return fetch(path, {
    ...init,
    headers,
    redirect: 'error',
    mode: 'same-origin',
  });
}
