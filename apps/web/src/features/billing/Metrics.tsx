import React, { useState } from 'react';
import {
  latencyKeys, resourceKeys, type GroupChoice, type Metric, type MetricTotals, type MetricCall,
} from '@gateway/contracts/billing';
import { Modal } from '../../components/Modal';
import { purposeNames } from '../settings/PurposeDefaults';
import { tokens } from './format';

export const names: Record<string, string> = { ...purposeNames, assistant: '工作台助手', voice_design: '音色设计', unknown: '未知用途' };
const labels: Record<Metric, string> = {
  upstreamCalls: '推理与建连', polls: '厂商轮询', downloads: '厂商下载',
  inputImages: '输入图片', outputImages: '交付图片', inputAudioMs: '输入音频', outputAudioMs: '输出音频',
  totalMs: '总耗时', queueMs: '排队', firstTextMs: '首个文本', firstAudioMs: '首个音频',
  imageGenerationMs: '生图观测',
};
export const projectName = ({ key, label }: GroupChoice) => key.includes('-') ? label + ' · ' + key : label;
const value = (key: Metric, n: number | null) => {
  const unit = key.endsWith('Ms') ? ' ms' : key.endsWith('Images') ? ' 张' : ' 次';
  if (n === null) return '—';
  return (n > 0 && n < 0.001 ? '<0.001' : n.toLocaleString('zh-CN', { maximumFractionDigits: 3 })) + unit;
};
export function callMetrics(call: MetricCall) {
  const project = call.projectId ? call.projectName + ' · ' + call.projectId
    : call.space === 'studio' ? '工作台' : call.space === 'local' ? '共享' : '旧记录';
  const streamed = ['speech_stream', 'realtime', 'realtime_transcript'].includes(call.purpose);
  const time = (date: string) => new Date(date).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
  return [
    ['项目与空间', project], ['主用途', names[call.purpose]],
    [call.status === 'blocked' ? '判定时间' : '受理时间', time(call.started) + ' 北京时间'],
    ['完成时间', call.ended && call.status !== 'blocked' ? time(call.ended) : '—'],
    ...[...latencyKeys, ...resourceKeys].map((k) => [
      k === 'outputAudioMs' && streamed ? '已传输出音频' : labels[k], value(k, call.metrics[k]),
    ]),
    ['实际费用', '不可核实，请查厂商账单'],
  ];
}

function reasons(counts: Record<string, number>) {
  return Object.entries(counts).map(([code, n]) => (
    <span key={code}>{code === 'unknown' ? '未知' : code} × {n}</span>
  ));
}

export function Summary({ totals: t }: { totals: MetricTotals }) {
  const measured = (keys: readonly Metric[]) => keys.map((k) => (
    <div key={k}>
      <small>{labels[k]}</small>
      <b>{value(k, t.metrics[k].value)}</b>
      <small>{t.metrics[k].samples} 个样本</small>
    </div>
  ));
  return (
    <>
      <div className="metrics">
        {[
          ['总 Token', tokens(t.tokens), t.reported],
          ['输入 Token', tokens(t.inputTokens), t.inputReported],
          ['输出 Token', tokens(t.outputTokens), t.outputReported],
        ].map(([title, n, count]) => (
          <div key={title}><small>{title}</small><strong>{n}</strong><small>{count} 个样本</small></div>
        ))}
      </div>
      <div className="usageCounts">
        {Object.entries({
          受理: t.calls, 成功: t.success, 失败: t.failed, 进行中: t.active, 拦截: t.blocked,
          成功率: t.successRate === null ? '—' : t.successRate.toLocaleString('zh-CN', {
            style: 'percent', maximumFractionDigits: 2,
          }),
        }).map(([title, n]) => <span key={title}>{title} <b>{n}</b></span>)}
      </div>
      <div className="usageSamples">
        <div><h3>资源合计</h3>{measured(resourceKeys)}</div>
        <div><h3>平均耗时</h3>{measured(latencyKeys)}</div>
      </div>
      <div className="usageNotes">
        {t.failed > 0 && <p>失败原因　{reasons(t.failures)}</p>}
        {t.blocked > 0 && <p>拦截原因　{reasons(t.blocks)}</p>}
        <p>{t.calls} 次调用，{t.reported} 次有总量。成功率只计已结束的调用。— 表示未知或不适用。</p>
        <p>音频按实际输入或已传输出统计。生图为网关观测，含轮询等待，不含下载和保存。实际费用不可核实。</p>
      </div>
    </>
  );
}

export function GroupStats({ group, label }: { group: MetricTotals; label: string }) {
  const [open, show] = useState(false);
  return (
    <>
      <button onClick={() => show(true)}>统计</button>
      {open && (
        <Modal wide title="分组统计" close={() => show(false)}>
          <p className="groupName">{label}</p>
          <Summary totals={group} />
        </Modal>
      )}
    </>
  );
}
