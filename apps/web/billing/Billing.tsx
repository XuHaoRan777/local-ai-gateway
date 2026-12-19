import React, { useEffect, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, RefreshCw, Search } from 'lucide-react';
import { api } from '../ui';
import { labels } from '../../../packages/contracts/catalog';
import type { Report, Call } from '../../../packages/contracts/billing';
import { money, usage, timestamp, Editor, describeRate, statusNames, type Edit } from './Editors';
import './billing.css';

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
const idTail = (s: string) => (s === 'studio' ? '本机' : s.slice(0, 8));
function meter(amount: number, maximum: number) {
  return (
    <div className="costBar">
      <div style={{ width: (maximum > 0 ? Math.min(100, (100 * amount) / maximum) : 0) + '%' }} />
    </div>
  );
}
function recorded(t: Report['totals'] | Report['groups'][number]) {
  return t.unknown > 0 && t.calls === t.unknown + t.active ? '待核账' : money(t.cost);
}
function charge(log: Call) {
  if (log.status === 'blocked') return '—';
  if (log.cost == null) return log.status === 'active' ? '进行中' : log.rate ? '待核账' : '未定价';
  return money(log.cost);
}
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
  const matches = (...words: string[]) =>
    words.join(' ').toLowerCase().includes(search.trim().toLowerCase());
  const units = t
    ? [
        t.tokens != null && Number(t.tokens).toLocaleString('zh-CN') + ' Token',
        t.images != null && t.images + ' 张图片',
        t.characters != null && Number(t.characters).toLocaleString('zh-CN') + ' 合成字符',
        t.ms != null && (Number(t.ms) / 60000).toFixed(2) + ' 分钟通话',
      ].filter(Boolean)
    : [];
  const prices = data?.prices.filter((x) =>
    matches(x.alias, x.name, x.vendor, x.upstream, labels[x.kind], !x.rate ? '未定价' : ''),
  );
  const budgets = data?.budgets.filter((x) => matches(x.project, x.owner));
  const max = Math.max(1, Math.ceil(((t?.calls || 0) + (t?.blocked || 0)) / 25));
  const page = Number(q.page);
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
                                  : l.cost != null &&
                                      l.reserved != null &&
                                      Number(l.cost) > Number(l.reserved)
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
                <button
                  disabled={page <= 1}
                  onClick={() => patch({ page: String(page - 1) })}
                  title="上一页"
                >
                  <ChevronLeft />
                </button>
                {page} / {max}
                <button
                  disabled={page >= max}
                  title="下一页"
                  onClick={() => patch({ page: String(page + 1) })}
                >
                  <ChevronRight />
                </button>
              </div>
            </>
          )}
          {tab === 2 && (
            <>
              <div className="feeTable">
                <table>
                  <thead>
                    <tr>
                      <th>项目</th>
                      <th>已入账</th>
                      <th>预占</th>
                      <th>月上限</th>
                      <th>可用额度</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {budgets?.map((b) => (
                      <tr key={b.owner}>
                        <td>
                          <b>{b.project}</b>
                          <small>
                            {idTail(b.owner)}
                            {!b.enabled ? ' · 已停用' : ''}
                          </small>
                        </td>
                        <td data-label="已入账">{money(b.cost)}</td>
                        <td data-label="预占">{money(b.held)}</td>
                        <td data-label="月上限" className="barCell">
                          {b.amount == null ? '不限' : money(b.amount)}
                          {b.amount != null && meter(Number(b.cost) + Number(b.held), Number(b.amount))}
                        </td>
                        <td data-label="可用额度">
                          {b.amount == null ? '不限' : b.uncovered ? '待核账' : money(b.available)}
                          {b.uncovered > 0 && <small>{b.uncovered} 笔无预占待结算</small>}
                          {b.amount != null && Number(b.available) <= Number(b.amount) * 0.2 && (
                            <small className="warnBudget">
                              {Number(b.available) <= 0 ? '额度已用尽' : '已用及预占达 80%'}
                            </small>
                          )}
                        </td>
                        <td>
                          <button onClick={() => open({ budget: b })}>设置上限</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!budgets?.length && <div className="emptyRow">没有匹配的项目</div>}
              </div>
              <p>
                每枚项目令牌单独计费。设置上限后，未定价模型会被拦截。价格、用量或预占与厂商结算有差异时，实际账单可能超出上限。
              </p>
            </>
          )}
          {tab === 3 && (
            <>
              <div className="feeTable">
                <table>
                  <thead>
                    <tr>
                      <th>模型 / 别名</th>
                      <th>厂商</th>
                      <th>能力</th>
                      <th>当前价格</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {prices?.map((p) => (
                      <tr key={p.alias}>
                        <td>
                          <b>{p.name}</b>
                          <small>{p.alias}</small>
                        </td>
                        <td data-label="厂商">{p.vendor}</td>
                        <td data-label="能力">{labels[p.kind]}</td>
                        <td data-label="当前价格">
                          {describeRate(p.rate)}
                          <small>{p.changed ? '更新于 ' + timestamp(p.changed) : ''}</small>
                        </td>
                        <td>
                          <button onClick={() => open({ price: p })}>
                            {p.rate ? '编辑价格' : '设置价格'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!prices?.length && (
                  <div className="emptyRow">
                    {data.prices.length ? '没有匹配的模型' : '先在设置中添加模型，再配置单价'}
                    {!data.prices.length && <button onClick={setup}>前往设置</button>}
                  </div>
                )}
              </div>
              <p>
                未定价调用会标记为待核账。更换模型连接、协议、上游 ID 或连接的厂商、地址后，请重新定价。
              </p>
            </>
          )}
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
