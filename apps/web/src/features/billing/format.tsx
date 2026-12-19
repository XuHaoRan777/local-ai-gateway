import React from 'react';
import { unitNames, type Rate, type Call, type Report } from '@gateway/contracts/billing';
export const statusNames = {
  active: '进行中',
  succeeded: '成功',
  failed: '失败',
  blocked: '已拦截',
  interrupted: '已中断',
};
export function money(n: string | null) {
  if (n == null) return '—';
  const [whole, fraction = ''] = n.split('.');
  return (
    '¥' + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + fraction.replace(/0+$/, '').padEnd(2, '0')
  );
}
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
export const describeRate = (r: Rate | null) =>
  !r
    ? '未定价'
    : unitNames[r.unit] +
      '  ' +
      (r.unit === 'tokens' ? money(r.input) + ' / ' + money(r.output) : money(r.price));
export function usage({ units: u }: Call) {
  const result = [];
  if (u.input != null || u.output != null)
    result.push((u.input ?? '—') + ' 入 / ' + (u.output ?? '—') + ' 出');
  else if (u.total != null) result.push(u.total + ' Token');
  if (u.images != null) result.push(u.images + ' 张');
  if (u.characters != null) result.push(u.characters + ' 字符');
  if (u.ms != null) result.push((u.ms / 1000).toFixed(2) + ' 秒');
  return result.join(' · ') || '—';
}
export const idTail = (s: string) => (s === 'studio' ? '本机' : s.slice(0, 8));
export function meter(amount: number, maximum: number) {
  return (
    <div className="costBar">
      <div style={{ width: (maximum > 0 ? Math.min(100, (100 * amount) / maximum) : 0) + '%' }} />
    </div>
  );
}
export function recorded(t: Report['totals'] | Report['groups'][number]) {
  return t.unknown > 0 && t.calls === t.unknown + t.active ? '待核账' : money(t.cost);
}
export function charge(log: Call) {
  if (log.status === 'blocked') return '—';
  if (log.cost == null) return log.status === 'active' ? '进行中' : log.rate ? '待核账' : '未定价';
  return money(log.cost);
}
