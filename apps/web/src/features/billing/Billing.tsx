import React, { useEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw, Search } from 'lucide-react';
import { api } from '../../api/studio';
import type { Report } from '@gateway/contracts/billing';
import { money, idTail, recorded, meter } from './format';
import { Editor, type Edit } from './Editor';
import { CallLog } from './CallLog';
import { Pricing, Budgets } from './Limits';

const tabs = ['费用概览', '调用日志', '项目预算', '模型价格'];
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
export function Billing({ setup }: { setup: () => void }) {
  const [data, setData] = useState<Report>();
  const [tab, go] = useState(0),
    [revision, reload] = useState(0),
    [error, warn] = useState(''),
    [busy, loading] = useState(false);
  const [edit, open] = useState<Edit>(),
    [q, query] = useState(defaults),
    [search, find] = useState('');
  const patch = (v: Partial<typeof q>) => query((old) => ({ ...old, page: '1', ...v }));
  const switchTo = (n: number) => {
    go(n);
    find('');
  };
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
    switchTo(1);
  };
  const units = t
    ? [
        t.tokens != null && Number(t.tokens).toLocaleString('zh-CN') + ' Token',
        t.images != null && t.images + ' 张图片',
        t.characters != null && Number(t.characters).toLocaleString('zh-CN') + ' 合成字符',
        t.ms != null && (Number(t.ms) / 60000).toFixed(2) + ' 分钟通话',
      ].filter(Boolean)
    : [];
  const empty = (
    <div className="emptyRow">
      {busy ? '正在读取…' : '没有匹配的调用记录'}
      <button onClick={() => patch(defaults)}>重置筛选</button>
    </div>
  );
  return (
    <main className="page billing">
      <div className="pageHead">
        <h1>用量与费用</h1>
        <i />
        <small>人民币 · 北京时间</small>
        <button disabled={busy} onClick={refresh} title="刷新用量">
          <RefreshCw />
        </button>
      </div>
      <div className="tabs">
        {tabs.map((s, i) => (
          <button key={i} className={tab === i ? 'active' : ''} onClick={() => switchTo(i)}>
            {s}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {data && t && (
        <>
          {tab < 2 ? (
            <div className="feeFilters">
              <input
                aria-label="账单月份"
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
                <option value="blocked">已拦截</option>
                <option value="pending">待核账</option>
                <option value="excess">超出预占</option>
              </select>
              <button
                onClick={() => {
                  patch(defaults);
                  find('');
                }}
              >
                重置
              </button>
              {q.id && (
                <button
                  className="active"
                  onClick={() => {
                    patch({ id: '' });
                    find('');
                  }}
                >
                  ID　{q.id.slice(0, 8)} ×
                </button>
              )}
            </div>
          ) : (
            <div className="feeFilters configTop">
              <p>
                {tab === 2
                  ? data.current + ' · 每月自动重置，未设上限时仍记录费用'
                  : data.prices.filter((p) => !p.rate).length + ' 个模型未定价 · 价格变更仅用于新调用'}
              </p>
              <i />
              <label>
                <Search />
                <input
                  placeholder={tab === 2 ? '搜索项目名称或 ID' : '搜索模型、厂商或未定价'}
                  value={search}
                  onChange={(e) => find(e.target.value)}
                />
              </label>
            </div>
          )}
          {tab === 0 && (
            <>
              <div className="metrics">
                <div>
                  <small>已入账费用</small>
                  <strong>{recorded(t)}</strong>
                  <small>按配置估算，含人工核账</small>
                </div>
                <div>
                  <small>调用次数</small>
                  <strong>{t.calls}</strong>
                  <small>
                    {t.success} 成功 · {t.failed} 失败 · {t.active} 进行中
                  </small>
                </div>
                <div>
                  <small>预占金额</small>
                  <strong>{money(t.held)}</strong>
                  <small>含进行中与未结算调用</small>
                </div>
                <div>
                  <small>待核账</small>
                  <strong>{t.unknown}</strong>
                  <button onClick={() => drill({ status: 'pending' })}>
                    查看明细 <ArrowUpRight />
                  </button>
                </div>
              </div>
              {units.length > 0 && (
                <div className="feeUnits">
                  <span>已记录用量</span>
                  {units.map((u) => (
                    <b key={String(u)}>{u}</b>
                  ))}
                </div>
              )}
              <div className="splitHead">
                <h2>费用分布</h2>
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
                        <th>调用</th>
                        <th>成功</th>
                        <th>失败</th>
                        <th>拦截</th>
                        <th>待核账</th>
                        <th>已入账费用</th>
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
                          <td data-label="调用">{g.calls}</td>
                          <td data-label="成功">{g.success}</td>
                          <td data-label="失败">{g.failed}</td>
                          <td data-label="拦截">{g.blocked}</td>
                          <td data-label="待核账">{g.unknown}</td>
                          <td data-label="已入账费用" className="barCell">
                            {recorded(g)}
                            {meter(Number(g.cost), Number(t.cost))}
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
              <div className="feeNote">
                <p>已拦截 {t.blocked} 次，不计入调用。待核账费用暂未汇总。</p>
                {!!t.excess && (
                  <button onClick={() => drill({ status: 'excess' })}>{t.excess} 笔超出预占</button>
                )}
                <i />
                <button onClick={() => switchTo(3)}>
                  配置模型价格 <ArrowUpRight />
                </button>
              </div>
            </>
          )}
          {tab === 1 && (
            <CallLog
              data={data}
              page={Number(q.page)}
              patch={patch}
              search={search}
              find={find}
              open={open}
              empty={empty}
            />
          )}
          {tab === 2 && <Budgets data={data} search={search} open={open} />}
          {tab === 3 && <Pricing data={data} search={search} open={open} setup={setup} />}
        </>
      )}
      {edit && (
        <Editor
          edit={edit}
          close={() => open(undefined)}
          saved={() => {
            open(undefined);
            refresh();
          }}
        />
      )}
    </main>
  );
}
