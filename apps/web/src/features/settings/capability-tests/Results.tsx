import React, { useState } from 'react';
import { FileSearch } from 'lucide-react';
import type { Call, Report } from '@gateway/contracts/billing';
import type { TestBatch, TestSummary } from '@gateway/contracts/capability-tests';
import { api } from '../../../api/studio';
import { callMonths } from './run';
import { TokenUsage, recordTime } from '../../../components/RecordDetails';
import { diagnostics } from '../../billing/CallLog';
import { statusNames } from '../../billing/format';

export const states = {
  unverified: '未验证',
  stale: '已过期',
  pending: '未发',
  running: '执行中',
  queued: '已受理 · 排队中',
  ticket: '已领票 · 待连接',
  passed: '通过',
  failed: '失败',
  blocked: '受阻',
  cancelled: '已取消',
  incomplete: '未完成',
  unknown: '待核实',
  skipped: '未发 · 已跳过',
};
const failures: Record<string, string> = {
  UNAVAILABLE: '目标已变化或组合不可用',
  TRANSPORT: '连接中断或超时',
  NO_TEXT: '没有识别出文字',
  NO_TOOL: '未收到工具请求',
  REJECTED: '上游拒绝',
  FORMAT: '格式终验失败',
  TIMEOUT: '等待超时',
  INCOMPLETE: '结果不完整',
  SAMPLE_MISMATCH: '样本结果不符',
  TICKET_EXPIRED: '票据过期',
  CANCELLED: '已取消',
  DISCONNECTED: '连接中断',
  CONFIG_CHANGED: '配置已变更',
  BUSY: '并发已满',
  LOCATION: '目标位置不符',
};
export function Counts({ items }: Pick<TestBatch, 'items'>) {
  const sum = (k: 'calls' | 'polls' | 'downloads') =>
    items.some((i) => i[k] === null) ? undefined : items.reduce((n, i) => n + i[k]!, 0);
  const calls = sum('calls'),
    polls = sum('polls'),
    downloads = sum('downloads');
  const total =
    calls === undefined || polls === undefined || downloads === undefined
      ? '未知'
      : calls + polls + downloads;
  return (
    <span>
      推理 / 连接 {calls ?? '未知'} · 轮询 {polls ?? '未知'} · 下载 {downloads ?? '未知'} · 总外呼{' '}
      {total}
    </span>
  );
}

function Lookup({ id, summary }: { id: string; summary: TestSummary }) {
  const [log, setLog] = useState<Call>();
  const [error, warn] = useState('');
  async function read() {
    try {
      for (const month of callMonths(summary.checkedAt, summary.durationMs)) {
        const report: Report = await api(
          'billing?id=' + encodeURIComponent(id) + '&month=' + month,
        );
        const item = report.logs.find((row) => row.request === id);
        if (item) {
          warn('');
          setLog(item);
          return;
        }
      }
      setLog(undefined);
      warn('暂无调用记录。仅领票或受理前被拒绝不会计量。');
    } catch {
      warn('无法读取调用日志，请在用量页按请求 ID 核对');
    }
  }
  return (
    <div className="testLookup">
      <code>{id}</code>
      <button onClick={read}>
        <FileSearch />
        核对调用
      </button>
      {error && <p>{error}</p>}
      {log && (
        <div>
          <p>
            {log.alias} · {log.upstream} · {statusNames[log.status]} · {recordTime(log.started)}
          </p>
          {log.job && <p>图像任务 {log.job}</p>}
          {diagnostics(log).map(([label, value]) => (
            <p key={label}>
              {label}　{value}
            </p>
          ))}
          <TokenUsage units={log.units} />
        </div>
      )}
    </div>
  );
}

export function Summary({ item }: { item: TestSummary }) {
  return (
    <>
      <p>
        <b data-state={item.status}>
          {item.source === 'mock' ? '模拟' : '上游'} · {states[item.status]}
        </b>
        {item.code && (
          <>
            {failures[item.code] && failures[item.code] !== states[item.status]
              ? ' · ' + failures[item.code]
              : ''}{' '}
            ({item.code})
          </>
        )}
        {item.result && <> · {item.result}</>}
      </p>
      {item.checkedAt && (
        <p>
          {recordTime(item.checkedAt)} · 耗时 {item.durationMs} ms
          {item.firstOutputMs !== undefined && <> · 首个有效输出 {item.firstOutputMs} ms</>}
        </p>
      )}
      <p>
        <Counts items={[item]} />
      </p>
      {item.diagnostic?.duplicateChargeRisk && (
        <p className="testWarn">再次提交可能重复计费，请先核实厂商记录。</p>
      )}
      {item.requestId && <Lookup key={item.requestId} id={item.requestId} summary={item} />}
    </>
  );
}
