import type { AccessAction, StudioAccess } from '@gateway/contracts/projects';

let session: string | undefined;
let leaving = false;
export const isolated = () => !!session;

// 身份只在本页内存中。失效时销毁整页，包括未完成的草稿、确认、对象 URL 和媒体。
export function resetStudio() {
  if (leaving) return;
  leaving = true;
  session = undefined;
  document.documentElement.style.visibility = 'hidden';
  location.reload();
}

export async function studioFetch(path: string, init: RequestInit = {}) {
  if (leaving || !path.startsWith('/studio/')) throw new Error('工作台已锁定');
  const current = session;
  const headers = new Headers(init.headers);
  headers.set('X-Studio', '1');
  if (current) headers.set('X-Studio-Session', current);
  const response = await fetch(path, {
    ...init,
    headers,
    redirect: 'error',
    mode: 'same-origin',
  });
  if (leaving || current !== session) throw new Error('工作台已切换');
  if (response.status === 403 && path !== '/studio/access') {
    // 误贴凭据也会被拒绝。核实会话后再决定是否需要清空页面。
    try {
      if ((await state()).isolated !== isolated()) resetStudio();
    } catch {
      resetStudio();
    }
  }
  return response;
}

export async function state(): Promise<StudioAccess> {
  const r = await studioFetch('/studio/access');
  if (r.status === 403 && session) resetStudio();
  if (!r.ok) throw new Error('暂时无法确认访问模式');
  const data = await r.json();
  if (typeof data.isolated !== 'boolean') throw new Error('访问模式未知');
  return data;
}

export async function pair(action: AccessAction, code: string) {
  const r = await studioFetch('/studio/access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, code }),
  });
  if (!r.ok) throw new Error('一次性码无效、已使用或过期，请按当前操作重新取码。');
  const data: StudioAccess = await r.json();
  if (data.isolated && data.session && data.expiresAt) {
    session = data.session;
    window.setTimeout(resetStudio, Math.max(0, Date.parse(data.expiresAt) - Date.now()));
  } else resetStudio();
}

export async function exitStudio() {
  const r = await studioFetch('/studio/access', { method: 'DELETE' });
  if (!r.ok && r.status !== 403) throw new Error('退出未确认，请重新退出');
  resetStudio();
}
