import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { labels } from '@gateway/contracts/catalog';
import type { Call, Report } from '@gateway/contracts/billing';
import { Modal } from '../../components/Modal';
import { timestamp, tokens, statusNames } from './format';

const stages = {
  validation: '输入校验', selection: '模型选择', upstream: '厂商调用',
  polling: '任务轮询', result: '结果处理', gateway: '网关处理',
};
const progress = {
  not_sent: '确定未发出', possible: '可能已受理', rejected: '明确拒绝', received: '已收到结果',
};

function statusLabel(call: Call) {
  if (call.status === 'blocked') {
    if (call.code === 'PROJECT_MONTHLY_LIMIT') return '项目月次数已满';
    if (call.code === 'PROJECT_CONCURRENCY_LIMIT') return '项目并发已满';
  }
  return statusNames[call.status];
}

export function diagnostics({ status, diagnostic: d }: Call) {
  if (!d) return status === 'failed' || status === 'interrupted' ? [['失败诊断', '无记录，重试风险未知']] : [];
  return [
    ['失败阶段', stages[d.stage]],
    ['上游进度', progress[d.upstreamState]],
    ['直接重试', d.retryable ? '可以稍后重试' : '否'],
    ['重复计费风险', d.duplicateChargeRisk ? '有，请先核对厂商记录和账单' : '无'],
  ];
}

type Props = {
  data: Report;
  page: number;
  patch: (v: { id?: string; page?: string }) => void;
  empty: React.ReactNode;
};
export function CallLog({ data, page, patch, empty }: Props) {
  const [search, find] = useState('');
  const [detail, open] = useState<Call>();
  const t = data.totals;
  const max = Math.max(1, Math.ceil(((t?.calls || 0) + (t?.blocked || 0)) / 25));
  return (
    <>
      <div className="logHead">
        <p>
          {t.calls} 次调用 · {tokens(t.tokens)} Token{t.blocked ? ' · 拦截 ' + t.blocked + ' 次' : ''}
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
                <th>厂商 / 模型</th>
                <th>状态</th>
                <th>总 Token</th>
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
                  <td data-label="厂商 / 模型">
                    {l.vendor}
                    <small>{l.alias}</small>
                  </td>
                  <td data-label="状态" className={'st ' + l.status}>
                    {statusLabel(l)}
                    <small>{l.code}</small>
                  </td>
                  <td data-label="总 Token">
                    {tokens(l.units.total)}
                    <small>
                      输入 {tokens(l.units.input)} · 输出 {tokens(l.units.output)}
                    </small>
                  </td>
                  <td>
                    <button onClick={() => open(l)}>详情</button>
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
      {detail && (
        <Modal close={() => open(undefined)} title="调用详情">
          <dl className="callDetail">
            {[
              ['厂商 / 模型', detail.vendor + ' · ' + detail.alias],
              ['上游模型', detail.upstream],
              ['状态', statusLabel(detail) + (detail.code ? ' · ' + detail.code : '')],
              ...diagnostics(detail),
              [
                '开始时间',
                new Date(detail.started).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) +
                  ' 北京时间',
              ],
              [
                '耗时',
                detail.status === 'blocked' ? '—' : detail.ended
                  ? ((Date.parse(detail.ended) - Date.parse(detail.started)) / 1000).toFixed(2) + ' 秒'
                  : '进行中',
              ],
              ['总 Token', tokens(detail.units.total)],
              ['输入 Token', tokens(detail.units.input)],
              ['输出 Token', tokens(detail.units.output)],
              ['调用 ID', detail.id],
              ['请求 ID', detail.request],
              ...(detail.job ? [['任务 ID', detail.job]] : []),
            ].map(([k, v]) => (
              <React.Fragment key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </React.Fragment>
            ))}
          </dl>
        </Modal>
      )}
    </>
  );
}
