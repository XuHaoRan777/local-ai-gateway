import React from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { labels } from '@gateway/contracts/catalog';
import type { Report } from '@gateway/contracts/billing';
import { usage, timestamp, recorded, statusNames, charge, money, idTail } from './format';
import type { Edit } from './Editor';

type Props = {
  data: Report;
  page: number;
  patch: (v: { id?: string; page?: string }) => void;
  search: string;
  find: (s: string) => void;
  open: (v: Edit) => void;
  empty: React.ReactNode;
};
export function CallLog({ data, page, patch, search, find, open, empty }: Props) {
  const t = data.totals;
  const max = Math.max(1, Math.ceil(((t?.calls || 0) + (t?.blocked || 0)) / 25));
  return (
    <>
      <div className="logHead">
        <p>
          {t.calls} 次调用 · {t.blocked} 次拦截 · 已入账 {recorded(t)}
        </p>
        <i />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            patch({ id: search.trim() });
          }}
        >
          <input
            aria-label="日志 ID"
            value={search}
            onChange={(e) => find(e.target.value)}
            placeholder="调用、请求或任务 ID"
            pattern="[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}"
          />
          <button title="查找 ID">
            <Search />
          </button>
        </form>
      </div>
      {data.logs.length ? (
        <div className="feeTable">
          <table>
            <thead>
              <tr>
                <th>开始时间</th>
                <th>项目</th>
                <th>厂商 / 模型</th>
                <th>状态</th>
                <th>用量</th>
                <th>费用</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.logs.map((l) => (
                <tr key={l.id}>
                  <td>
                    {timestamp(l.started)}
                    <small>
                      {labels[l.kind]}
                      {l.source === 'assistant' ? '助手' : ''}
                    </small>
                  </td>
                  <td data-label="项目">
                    {l.project}
                    <small>{idTail(l.owner)}</small>
                  </td>
                  <td data-label="厂商 / 模型">
                    {l.vendor}
                    <small>{l.alias}</small>
                  </td>
                  <td data-label="状态" className={'st ' + l.status}>
                    {statusNames[l.status]}
                    <small>{l.code}</small>
                  </td>
                  <td data-label="用量">{usage(l)}</td>
                  <td data-label="费用">
                    {charge(l)}
                    <small>
                      {l.reconciled
                        ? '已核账'
                        : l.cost == null && l.reserved != null
                          ? '预占 ' + money(l.reserved)
                          : l.cost != null && l.reserved != null && Number(l.cost) > Number(l.reserved)
                            ? '超出预占'
                            : ''}
                    </small>
                  </td>
                  <td>
                    <button onClick={() => open({ call: l })}>详情</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        empty
      )}
      <div className="feeNote">
        <small>日志不记录提示词、回复、音频或密钥</small>
        <i />
        <button disabled={page <= 1} onClick={() => patch({ page: String(page - 1) })} title="上一页">
          <ChevronLeft />
        </button>
        {page} / {max}
        <button disabled={page >= max} title="下一页" onClick={() => patch({ page: String(page + 1) })}>
          <ChevronRight />
        </button>
      </div>
    </>
  );
}
