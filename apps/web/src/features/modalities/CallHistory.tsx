import React, { useEffect, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import type { Call, Report } from '@gateway/contracts/billing';
import { Modal } from '../../components/Modal';
import { RecordFields, recordTime, TokenUsage } from '../../components/RecordDetails';
import { labels } from '@gateway/contracts/catalog';
import { api } from '../../api/studio';
import { statusNames, timestamp, tokens } from '../billing/format';
import './history.css';

const sources = {
  text: 'chat',
  speech: 'speech',
  realtime: 'realtime',
  transcription: 'transcription',
} as const;
const notes = {
  text: '每轮对话记录一次，不保存对话正文。',
  speech: '每次合成记录一次，不保存朗读文本和音频。',
  realtime: '按会话记录，不保存录音。',
  transcription: '文件按请求、实时识别按会话记录，不保存录音和识别文本。',
};

type Props = { mode: keyof typeof sources; openStudio: () => void };

function CallDetails({
  call,
  mode,
  close,
}: {
  call: Call;
  mode: Props['mode'];
  close: () => void;
}) {
  const duration = call.ended
    ? ((Date.parse(call.ended) - Date.parse(call.started)) / 1000).toFixed(2) + ' 秒'
    : call.status === 'active'
      ? '进行中'
      : '—';
  return (
    <Modal title={labels[mode] + '调用详情'} close={close}>
      <div className="historyCallDetails">
        <div className="row">
          <b>{call.alias}</b>
          <i />
          <span className={call.status}>{statusNames[call.status]}</span>
        </div>
        <RecordFields
          rows={[
            ['厂商', call.vendor],
            ['上游模型', call.upstream],
            ...(call.code ? [['错误码', call.code] as [string, string]] : []),
            ['开始时间', recordTime(call.started) + ' 北京时间'],
            ['结束时间', call.ended ? recordTime(call.ended) + ' 北京时间' : '—'],
            ['耗时', duration],
          ]}
        />
        <TokenUsage units={call.units} />
        <RecordFields
          rows={[
            ['调用 ID', call.id],
            ['请求 ID', call.request],
          ]}
        />
        <p>{notes[mode]}</p>
      </div>
    </Modal>
  );
}

export function CallHistory({ mode, openStudio }: Props) {
  const [query, setQuery] = useState({ month: '', page: 1 });
  const [data, setData] = useState<Report>();
  const [detailId, open] = useState('');
  // 从最新一页按 ID 取详情，活动会话结束后弹窗也能显示最终用量。
  const detail = detailId && data?.logs.find((call) => call.id === detailId);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const { month, page } = query;
  function load(nextPage = page, nextMonth = month) {
    // Hide the old rows in the same render that changes the month or page.
    open('');
    setBusy(true);
    setError('');
    setQuery({ month: nextMonth, page: nextPage });
  }
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const params = new URLSearchParams({
      source: sources[mode],
      page: String(page),
    });
    if (month) params.set('month', month);
    async function read() {
      try {
        const result: Report = await api('billing?' + params);
        if (!active) return;
        setData(result);
        // Leaving a live session can open history before its closing usage has been recorded.
        if (result.logs.some((call) => call.status === 'active')) {
          timer = window.setTimeout(read, 2000);
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : '无法读取历史记录');
      } finally {
        if (active) setBusy(false);
      }
    }
    void read();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [mode, query]);

  const count = data ? data.totals.calls + data.totals.blocked : 0;
  const pages = Math.max(1, Math.ceil(count / 25));
  const label = labels[mode];
  return (
    <main className="page callHistory">
      <div className="pageHead">
        <h1>{label}历史</h1>
        <i />
        <input
          type="month"
          aria-label="历史月份"
          min="2000-01"
          max={data?.current}
          value={month || data?.current || ''}
          onChange={(e) => load(1, e.target.value)}
        />
        <button aria-label="刷新历史" disabled={busy} onClick={() => load()}>
          <RefreshCw className={busy ? 'spin' : ''} />
        </button>
      </div>
      <p>{notes[mode]}</p>
      {busy ? (
        <div className="emptyRow" role="status">
          正在读取记录…
        </div>
      ) : error ? (
        <div className="emptyRow" role="alert">
          {error}
          <button onClick={() => load()}>重试</button>
        </div>
      ) : !data?.logs.length ? (
        <div className="emptyRow">
          所选月份暂无{label}记录
          <button onClick={openStudio}>
            前往工作台 <ArrowRight />
          </button>
        </div>
      ) : (
        <>
          <table aria-label={label + '调用记录'}>
            <thead>
              <tr>
                <th>开始时间（北京时间）</th>
                <th>模型</th>
                <th>状态</th>
                <th>总 Token</th>
                <th aria-label="详情" />
              </tr>
            </thead>
            <tbody>
              {data.logs.map((call) => (
                <tr key={call.id} onClick={() => open(call.id)}>
                  <td>
                    <time dateTime={call.started}>{timestamp(call.started)}</time>
                  </td>
                  <td>
                    <b>{call.alias}</b>
                    <small>
                      {call.vendor} · {call.upstream}
                    </small>
                  </td>
                  <td>
                    <span className={call.status}>{statusNames[call.status]}</span>
                    {call.code && <small>{call.code}</small>}
                  </td>
                  <td>
                    {tokens(call.units.total)}
                    <small>
                      输入 {tokens(call.units.input)} · 输出 {tokens(call.units.output)}
                    </small>
                  </td>
                  <td>
                    <button aria-haspopup="dialog">详情</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row historyPages">
            共 {count} 条　「—」表示未上报
            <i />
            {pages > 1 && (
              <>
                <button aria-label="上一页" disabled={page <= 1} onClick={() => load(page - 1)}>
                  <ChevronLeft />
                </button>
                {page} / {pages}
                <button aria-label="下一页" disabled={page >= pages} onClick={() => load(page + 1)}>
                  <ChevronRight />
                </button>
              </>
            )}
          </div>
        </>
      )}
      {detail && <CallDetails call={detail} mode={mode} close={() => open('')} />}
    </main>
  );
}
