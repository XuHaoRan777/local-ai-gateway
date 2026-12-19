import React, { useState, useEffect } from 'react';
import { Modal, api } from '../ui';
import {
  unitNames,
  options,
  type Rate,
  type PriceRow,
  type Budget,
  type Call,
} from '../../../packages/contracts/billing';
import { labels } from '../../../packages/contracts/catalog';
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
export type Edit = { price: PriceRow } | { budget: Budget } | { call: Call };
const decimal = '(?:0|[1-9][0-9]{0,8})(?:[.][0-9]{1,9})?';
function editable(value?: string | null) {
  return value?.includes('.') ? value.replace(/0+$/, '').replace(/[.]$/, '') : (value ?? '');
}
function MoneyInput({ title, value, set }: { title: string; value: string; set: (v: string) => void }) {
  return (
    <label>
      {title}
      <input
        required
        inputMode="decimal"
        pattern={decimal}
        title="请输入非负金额，整数与小数各最多 9 位"
        placeholder="0.00"
        value={value}
        onChange={(e) => set(e.target.value.trim())}
      />
    </label>
  );
}
export function Editor({ edit, close, saved }: { edit: Edit; close: () => void; saved: () => void }) {
  const p = 'price' in edit ? edit.price : null,
    b = 'budget' in edit ? edit.budget : null,
    log = 'call' in edit ? edit.call : null;
  const r = p?.rate;
  const [unit, choose] = useState<Rate['unit']>(r?.unit ?? (p ? options[p.kind][0] : 'request'));
  const [value, change] = useState(
    r ? (r.unit === 'tokens' ? r.input : r.price) : editable(b?.amount ?? log?.cost),
  );
  const [out, changeOut] = useState(r?.unit === 'tokens' ? r.output : '');
  const [ceiling, limit] = useState(r && 'ceiling' in r ? String(r.ceiling) : '');
  const [error, warn] = useState(''),
    [busy, lock] = useState(false);
  const [history, load] = useState<{ previous: string | null; amount: string; changed: string }[]>([]);
  const token = unit === 'tokens' || unit === 'total';
  useEffect(() => {
    if (log?.reconciled)
      api('billing/adjustments?id=' + log.id)
        .then(load)
        .catch((e) => warn(e.message));
  }, [log]);
  async function save(clear = false) {
    lock(true);
    warn('');
    try {
      if (p) {
        const rate =
          unit === 'tokens'
            ? { unit, input: value, output: out, ceiling: Number(ceiling) }
            : unit === 'total'
              ? { unit, price: value, ceiling: Number(ceiling) }
              : { unit, price: value };
        await api('billing/price', { alias: p.alias, rate: clear ? null : rate }, 'PUT');
      } else if (b) await api('billing/budget', { owner: b.owner, amount: clear ? null : value }, 'PUT');
      else if (log) await api('billing/cost', { id: log.id, previous: log.cost, amount: value }, 'PUT');
      saved();
    } catch (e: any) {
      warn(e.message);
      lock(false);
    }
  }
  const readonly = log && ['active', 'blocked'].includes(log.status);
  return (
    <Modal close={close} title={p ? '模型价格' : b ? '项目月预算' : '调用详情'}>
      <form
        className="feeEdit"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {p && (
          <>
            <strong>{p.name}</strong>
            <p>
              {p.vendor} · {p.alias} · {p.upstream}
            </p>
            <label>
              计价方式
              <select
                value={unit}
                onChange={(e) => {
                  choose(e.target.value as Rate['unit']);
                  change('');
                  changeOut('');
                  limit('');
                }}
              >
                {options[p.kind].map((u) => (
                  <option key={u} value={u}>
                    {unitNames[u]}
                  </option>
                ))}
              </select>
            </label>
            <div className={unit === 'tokens' ? 'fields' : ''}>
              <MoneyInput
                title={unit === 'tokens' ? '输入价格（元 / 百万 Token）' : '单价（元）'}
                value={value}
                set={change}
              />
              {unit === 'tokens' && (
                <MoneyInput title="输出价格（元 / 百万 Token）" value={out} set={changeOut} />
              )}
            </div>
            {token && (
              <>
                <label>
                  单次 Token 上限（输入与输出合计）
                  <input
                    type="number"
                    min="1"
                    max="1000000000"
                    required
                    value={ceiling}
                    onChange={(e) => limit(e.target.value)}
                    placeholder="按厂商公布的最大上下文填写"
                  />
                </label>
                <p>
                  按较高单价预占
                  {value && ceiling && (unit !== 'tokens' || out)
                    ? '约 ' +
                      money(
                        (
                          (Math.max(Number(value), unit === 'tokens' ? Number(out) : 0) *
                            Number(ceiling)) /
                          1e6
                        ).toFixed(9),
                      )
                    : ''}
                  ，按返回用量结算。此处仅用于预占，填低可能超支。
                </p>
              </>
            )}
            {unit === 'minute' && <p>按 10 分钟预占，从会话就绪开始按毫秒折算。</p>}
            {unit === 'image' && <p>按请求张数预占，按厂商返回的计费张数或结果张数结算。</p>}
            {unit === 'characters' && <p>按输入字符数折算，含空格、标点和换行。</p>}
            <p>统一按人民币记账。填 0 表示免费，新价格只用于之后的调用。</p>
          </>
        )}
        {b && (
          <>
            <strong>{b.project}</strong>
            <p>
              本月已入账 {money(b.cost)}，另有 {money(b.held)} 预占。
            </p>
            <MoneyInput title="每月上限（元）" value={value} set={change} />
            <p>按北京时间自然月重置，每月沿用此上限。填 0 暂停新调用。已提交的任务和会话继续执行。</p>
            <p>
              设置上限后，未定价模型或本月有未预占的未知费用时，系统会拦截新调用。上限按本地价格和预占额执行。
            </p>
          </>
        )}
        {log && (
          <>
            <strong>
              {log.vendor} · {log.alias}
            </strong>
            <p>
              {log.project} · {labels[log.kind]}
              {log.source === 'assistant' ? '助手' : ''} · {statusNames[log.status]} {log.code}
            </p>
            <dl>
              {[
                [
                  '开始时间',
                  new Date(log.started).toLocaleString('zh-CN', {
                    timeZone: 'Asia/Shanghai',
                    hour12: false,
                  }) + ' 北京时间',
                ],
                [
                  '耗时',
                  log.ended
                    ? ((Date.parse(log.ended) - Date.parse(log.started)) / 1000).toFixed(2) + ' 秒'
                    : '进行中',
                ],
                ['连接 / 上游', log.connection + ' / ' + log.upstream],
                [
                  '用量',
                  usage(log) +
                    (log.units.requested ? ' · 申请 ' + log.units.requested + ' 张' : '') +
                    (log.units.total != null && (log.units.input != null || log.units.output != null)
                      ? ' · 合计 ' + log.units.total + ' Token'
                      : ''),
                ],
                [
                  '价格快照',
                  describeRate(log.rate) +
                    (log.rate && 'ceiling' in log.rate ? ' · 上限 ' + log.rate.ceiling : ''),
                ],
                ['初始预占', money(log.reserved)],
                ['自动计费', money(log.original)],
                ['调用 ID', log.id],
                ['请求 ID', log.request],
                ...(log.job ? [['任务 ID', log.job]] : []),
              ].map(([k, v]) => (
                <React.Fragment key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </React.Fragment>
              ))}
            </dl>
            {!readonly && (
              <>
                <MoneyInput title="核实后金额（元）" value={value} set={change} />
                <p>
                  对照厂商账单填写，确认未扣费可填
                  0。保存后更新原月份的费用并释放该笔预占，保留每次修改记录。
                </p>
                {history.map((h, i) => (
                  <p key={i}>
                    {timestamp(h.changed)}　{money(h.previous)} → {money(h.amount)}
                  </p>
                ))}
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {!readonly && (
          <footer>
            {(r || b?.amount != null) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      p ? '清除后，有预算的项目将无法调用这个模型。继续？' : '解除此项目的月预算限制？',
                    )
                  )
                    void save(true);
                }}
              >
                {p ? '清除价格' : '解除上限'}
              </button>
            )}
            <i />
            <button type="button" onClick={close}>
              取消
            </button>
            <button className="primary" disabled={busy} type="submit">
              {log ? '确认核账' : '保存'}
            </button>
          </footer>
        )}
      </form>
    </Modal>
  );
}
