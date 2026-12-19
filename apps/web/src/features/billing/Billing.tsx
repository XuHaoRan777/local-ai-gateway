import React, { useEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { api } from '../../api/studio';
import type { Report } from '@gateway/contracts/billing';
import { idTail, tokens } from './format';
import { CallLog } from './CallLog';

const tabs = ['用量概览', '调用日志'];
const groupNames = { vendor: '厂商', model: '模型', project: '项目' };
const dimensions = { vendor: 'vendor', model: 'alias', project: 'owner' } as const;
const defaults = {
  vendor: '',
  alias: '',
  owner: '',
  month: '',
  status: '',
  group: 'vendor' as keyof typeof groupNames,
  page: '1',
  id: '',
};
export function Billing() {
  const [data, setData] = useState<Report>();
  const [tab, go] = useState(0),
    [revision, reload] = useState(0),
    [error, warn] = useState(''),
    [busy, loading] = useState(false);
  const [q, query] = useState(defaults);
  const patch = (v: Partial<typeof q>) => query((old) => ({ ...old, page: '1', ...v }));
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(Object.entries(q).filter(([, v]) => v));
    warn('');
    loading(true);
    api('billing?' + params)
      .then((response) => {
        if (active) setData(response);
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
        <h1>Token 用量</h1>
        <i />
        <small>北京时间</small>
        <button disabled={busy} onClick={refresh} title="刷新用量">
          <RefreshCw />
        </button>
      </div>
      <div className="tabs">
        {tabs.map((s, i) => (
          <button key={i} className={tab === i ? 'active' : ''} onClick={() => go(i)}>
            {s}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {data && t && (
        <>
          <div className="feeFilters">
            <input
              aria-label="用量月份"
              type="month"
              min="2000-01"
              max={data.current}
              value={q.month || data.current}
              onChange={(e) => patch({ month: e.target.value })}
            />
            <select
              aria-label="筛选项目"
              value={q.owner}
              onChange={(e) => patch({ owner: e.target.value })}
            >
              <option value="">全部项目</option>
              {data.projects.map((p) => (
                <option key={p.owner} value={p.owner}>
                  {p.project} · {idTail(p.owner)}
                </option>
              ))}
              {q.owner && !data.projects.some((p) => p.owner === q.owner) && (
                <option value={q.owner}>{idTail(q.owner)}</option>
              )}
            </select>
            {(['vendor', 'alias'] as const).map((k) => (
              <select
                key={k}
                aria-label={k === 'vendor' ? '筛选厂商' : '筛选模型'}
                value={q[k]}
                onChange={(e) => patch({ [k]: e.target.value })}
              >
                <option value="">{k === 'vendor' ? '全部厂商' : '全部模型'}</option>
                {Array.from(new Set([...(k === 'vendor' ? data.vendors : data.aliases), q[k]]))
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
              <option value="blocked">历史拦截</option>
            </select>
            <button onClick={() => patch(defaults)}>重置</button>
            {q.id && (
              <button className="active" onClick={() => patch({ id: '' })}>
                ID　{q.id.slice(0, 8)} ×
              </button>
            )}
          </div>
          {tab === 0 ? (
            <>
              <div className="metrics">
                <div>
                  <small>总 Token</small>
                  <strong>{tokens(t.tokens)}</strong>
                </div>
                <div>
                  <small>输入 Token</small>
                  <strong>{tokens(t.inputTokens)}</strong>
                </div>
                <div>
                  <small>输出 Token</small>
                  <strong>{tokens(t.outputTokens)}</strong>
                </div>
              </div>
              <div className="feeNote">
                <p>
                  {t.calls} 次调用，{t.reported} 次有总量。— 表示未上报。
                </p>
              </div>
              <div className="splitHead">
                <h2>用量分布</h2>
                <i />
                <div>
                  {(Object.keys(groupNames) as Array<keyof typeof groupNames>).map((k) => (
                    <button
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
                            <b>{g.label}</b>
                            {q.group === 'project' && <small>{idTail(g.key)}</small>}
                          </td>
                          <td data-label="调用次数">{g.calls}</td>
                          <td data-label="输入 Token">{tokens(g.inputTokens)}</td>
                          <td data-label="输出 Token">{tokens(g.outputTokens)}</td>
                          <td data-label="总 Token" className="barCell">
                            <b>{tokens(g.tokens)}</b>
                            {g.tokens != null && Number(t.tokens) > 0 && (
                              <div className="tokenBar">
                                <div
                                  style={{ width: (100 * Number(g.tokens)) / Number(t.tokens) + '%' }}
                                />
                              </div>
                            )}
                          </td>
                          <td>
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
