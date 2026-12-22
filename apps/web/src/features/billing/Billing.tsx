import React, { useEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { api } from '../../api/studio';
import { Summary, GroupStats, names, projectName } from './Metrics';
import type { MetricReport } from '@gateway/contracts/billing';
import { tokens } from './format';
import { CallLog } from './CallLog';

const tabs = ['用量概览', '调用日志'];
const groupNames = { project: '项目', purpose: '用途', vendor: '厂商', model: '模型' };
const dimensions = { project: 'projectId', purpose: 'purpose', vendor: 'vendor', model: 'alias' } as const;
const defaults = {
  projectId: '',
  purpose: '',
  vendor: '',
  alias: '',
  month: '',
  status: '',
  group: 'vendor' as keyof typeof groupNames,
  page: '1',
  id: '',
};
export function Billing() {
  const [result, setResult] = useState<{
    q: typeof defaults; revision: number; report: MetricReport;
  }>();
  const [tab, go] = useState(0),
    [revision, reload] = useState(0),
    [error, warn] = useState(''),
    [busy, loading] = useState(false);
  const [q, query] = useState(defaults);
  const data = result?.q === q && result.revision === revision ? result.report : undefined;
  const patch = (v: Partial<typeof q>) => query((old) => ({ ...old, page: '1', ...v }));
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(Object.entries(q).filter(([, v]) => v));
    warn('');
    loading(true);
    api('billing?view=metrics&' + params)
      .then((response) => {
        if (active) setResult({ q, revision, report: response });
      })
      .catch((e) => {
        if (active) warn(e.message);
      })
      .finally(() => {
        if (active) loading(false);
      });
    return () => {
      active = false;
    };
  }, [revision, q]);
  const t = data?.totals;
  const refresh = () => reload((n) => n + 1);
  const drill = (filter: Partial<typeof q>) => {
    patch(filter);
    go(1);
  };
  const empty = (
    <div className="emptyRow">
      {busy ? '正在读取…' : '没有匹配的调用记录'}
      <button onClick={() => patch(defaults)}>重置筛选</button>
    </div>
  );
  return (
    <main className="page billing">
      <div className="pageHead">
        <h1>调用用量</h1>
        <i />
        <small>北京时间</small>
        <button disabled={busy} onClick={refresh} title="刷新用量">
          <RefreshCw />
        </button>
      </div>
      <div className="tabs">
        {tabs.map((s, i) => (
          <button
            key={i}
            aria-pressed={tab === i}
            className={tab === i ? 'active' : ''}
            onClick={() => go(i)}
          >
            {s}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="feeFilters">
        <input
          aria-label="用量月份"
          type="month"
          min="2000-01"
          max={data?.current ?? result?.report.current}
          value={q.month || data?.current || result?.report.current || ''}
          onChange={(e) => patch({ month: e.target.value })}
        />
        <select aria-label="筛选项目" value={q.projectId}
          onChange={(e) => patch({ projectId: e.target.value })}>
          <option value="">全部项目与空间</option>
          {data?.projects.map((p) => <option key={p.key} value={p.key}>{projectName(p)}</option>)}
          {q.projectId && !data?.projects.some((p) => p.key === q.projectId) &&
            <option value={q.projectId}>{q.projectId}</option>}
        </select>
        <select aria-label="筛选用途" value={q.purpose} onChange={(e) => patch({ purpose: e.target.value })}>
          <option value="">全部用途</option>
          {[...new Set([...(data?.purposes ?? []), q.purpose])].filter(Boolean).map((p) =>
            <option key={p} value={p}>{names[p]}</option>)}
        </select>
        {(['vendor', 'alias'] as const).map((k) => (
          <select
            key={k}
            aria-label={k === 'vendor' ? '筛选厂商' : '筛选模型'}
            value={q[k]}
            onChange={(e) => patch({ [k]: e.target.value })}
          >
            <option value="">{k === 'vendor' ? '全部厂商' : '全部模型'}</option>
            {Array.from(new Set([...(data ? (k === 'vendor' ? data.vendors : data.aliases) : []), q[k]]))
              .filter(Boolean)
              .map((s) => (
                <option key={s}>{s}</option>
              ))}
          </select>
        ))}
        <select
          aria-label="筛选状态"
          value={q.status}
          onChange={(e) => patch({ status: e.target.value })}
        >
          <option value="">全部状态</option>
          <option value="succeeded">成功</option>
          <option value="failed">失败与中断</option>
          <option value="active">进行中</option>
          <option value="blocked">拦截</option>
        </select>
        <button onClick={() => patch(defaults)}>重置</button>
        {q.id && (
          <button className="active" onClick={() => patch({ id: '' })}>
            ID　{q.id.slice(0, 8)} ×
          </button>
        )}
      </div>
      {busy && !data && <p role="status">正在读取…</p>}
      {data && t && (
        <>
          {tab === 0 ? (
            <>
              <Summary totals={t} />
              <div className="splitHead">
                <h2>用量分布</h2>
                <i />
                <div>
                  {(Object.keys(groupNames) as Array<keyof typeof groupNames>).map((k) => (
                    <button
                      aria-pressed={k === q.group}
                      className={k === q.group ? 'active' : ''}
                      key={k}
                      onClick={() => patch({ group: k })}
                    >
                      按{groupNames[k]}
                    </button>
                  ))}
                </div>
              </div>
              {data.groups.length ? (
                <div className="feeTable">
                  <table>
                    <thead>
                      <tr>
                        <th>{groupNames[q.group]}</th>
                        <th>调用次数</th>
                        <th>输入 Token</th>
                        <th>输出 Token</th>
                        <th>总 Token</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {data.groups.map((g) => (
                        <tr key={g.key}>
                          <td>
                            <b>{q.group === 'purpose' ? names[g.key] : g.label}</b>
                            {q.group === 'project' && g.key.includes('-') && <small>{g.key}</small>}
                          </td>
                          <td data-label="调用次数">{g.calls}<small>拦截 {g.blocked}</small></td>
                          <td data-label="输入 Token">{tokens(g.inputTokens)}</td>
                          <td data-label="输出 Token">{tokens(g.outputTokens)}</td>
                          <td data-label="总 Token" className="barCell">
                            <b>{tokens(g.tokens)}</b>
                            {g.tokens != null && Number(t.tokens) > 0 && (
                              <div className="tokenBar">
                                <div
                                  style={{
                                    width: (100 * Number(g.tokens)) / Number(t.tokens) + '%',
                                  }}
                                />
                              </div>
                            )}
                          </td>
                          <td>
                            <GroupStats group={g} label={q.group === 'purpose' ? names[g.key] :
                              q.group === 'project' ? projectName(g) : g.label} />
                            <button onClick={() => drill({ [dimensions[q.group]]: g.key })}>
                              明细 <ArrowUpRight />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                empty
              )}
            </>
          ) : (
            <CallLog key={q.id} data={data} page={Number(q.page)} patch={patch} empty={empty} />
          )}
        </>
      )}
    </main>
  );
}
