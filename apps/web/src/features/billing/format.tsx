export const statusNames = {
  active: '进行中',
  succeeded: '成功',
  failed: '失败',
  blocked: '历史拦截',
  interrupted: '已中断',
};
export const timestamp = (s: string) =>
  new Date(s).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
export const idTail = (s: string) => (s === 'studio' ? '本机' : s.slice(0, 8));
export const tokens = (value?: string | number | null) =>
  value == null ? '—' : BigInt(value).toLocaleString('zh-CN');
