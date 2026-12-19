import React from 'react';
import type { Units } from '@gateway/contracts/billing';
import './recordDetails.css';

export function recordTime(date: string) {
  return new Date(date).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
}

export function RecordFields({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="recordFields">
      {rows.map(([label, value]) => (
        <React.Fragment key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

// 图像模板可映射任意数值。只把符合调用记录口径的三个字段作为 Token。
function measured(n?: number) {
  return n != null && Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000 ? n : undefined;
}

export function TokenUsage({ units, task = false }: { units: Units; task?: boolean }) {
  const input = measured(units.input);
  const output = measured(units.output);
  const total =
    measured(units.total) ?? (input != null && output != null ? input + output : undefined);
  const values = [total, input, output];
  return (
    <div className="recordUsage">
      <div className="row">
        <h3>{task ? '整次任务消耗' : '本次调用消耗'}</h3>
        <i />
        {values.includes(undefined) && <small>— 表示未上报</small>}
      </div>
      <dl>
        {['总 Token', '输入 Token', '输出 Token'].map((name, i) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{values[i]?.toLocaleString('zh-CN') ?? '—'}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
