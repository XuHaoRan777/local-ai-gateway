import React from 'react';
import { labels } from '@gateway/contracts/catalog';
import type { Report } from '@gateway/contracts/billing';
import { money, describeRate, timestamp, idTail, meter } from './format';
import type { Edit } from './Editor';

type Props = { data: Report; search: string; open: (v: Edit) => void };
function matches(search: string, ...words: string[]) {
  return words.join(' ').toLowerCase().includes(search.trim().toLowerCase());
}

export function Budgets({ data, search, open }: Props) {
  const budgets = data.budgets.filter((x) => matches(search, x.project, x.owner));
  return (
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
            {budgets.map((b) => (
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
        {!budgets.length && <div className="emptyRow">没有匹配的项目</div>}
      </div>
      <p>
        每枚项目令牌单独计费。设置上限后，未定价模型会被拦截。价格、用量或预占与厂商结算有差异时，实际账单可能超出上限。
      </p>
    </>
  );
}

export function Pricing({ data, search, open, setup }: Props & { setup: () => void }) {
  const prices = data.prices.filter((x) =>
    matches(search, x.alias, x.name, x.vendor, x.upstream, labels[x.kind], !x.rate ? '未定价' : ''),
  );
  return (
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
            {prices.map((p) => (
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
                  <button onClick={() => open({ price: p })}>{p.rate ? '编辑价格' : '设置价格'}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!prices.length && (
          <div className="emptyRow">
            {data.prices.length ? '没有匹配的模型' : '先在设置中添加模型，再配置单价'}
            {!data.prices.length && <button onClick={setup}>前往设置</button>}
          </div>
        )}
      </div>
      <p>未定价调用会标记为待核账。更换模型连接、协议、上游 ID 或连接的厂商、地址后，请重新定价。</p>
    </>
  );
}
