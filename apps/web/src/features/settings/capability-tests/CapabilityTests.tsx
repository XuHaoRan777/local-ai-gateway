import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, RefreshCw, Square, Trash2 } from 'lucide-react';
import {
  checks,
  type TestCase,
  type TestCatalog,
  type TestBatch,
} from '@gateway/contracts/capability-tests';
import { baseOf, defaultKinds, purposes } from '@gateway/contracts/purposes';
import { labels, type Capability } from '@gateway/contracts/catalog';
import { Modal } from '../../../components/Modal';
import { api } from '../../../api/studio';
import { purposeNames, reasonNames } from '../PurposeDefaults';
import { Counts, Summary, states } from './Results';
import { identify, TestRun, underway, type Recording } from './run';
import type { MicAction } from './live';
import './tests.css';

const category = (c: TestCase) => {
  const kind = defaultKinds[baseOf(c.purpose)];
  return kind === 'realtime_asr' ? 'transcription' : kind;
};
const reason = { ...reasonNames, unadapted: '尚未适配', sample: '请先选择录音' };
function target(c: TestCase) {
  const by = {
    model: '直接指定',
    default: '基础默认',
    assigned: '单独指定',
    inherited: '跟随' + purposeNames[baseOf(c.purpose)],
    off: '已停用',
  }[c.source];
  return [by, c.alias, c.upstream && c.upstream !== c.alias ? c.upstream : '', c.destination]
    .filter(Boolean)
    .join(' · ');
}
function Sample({ item }: { item: TestCase }) {
  const { sample } = item;
  return (
    <div className="testSample">
      <p>{sample.text}</p>
      {sample.images?.map((src, i) => (
        <img key={src} alt={'样本 ' + (i + 1)} src={src} />
      ))}
      {sample.parameters && <p className="testParameters">{sample.parameters}</p>}
      <p>
        {item.estimatedCalls}。{item.notice}
      </p>
    </div>
  );
}
function History({ item }: { item: TestCase }) {
  if (!item.latest.length) return null;
  return (
    <details>
      <summary>最近验证 · {item.latest.map((r) => states[r.status]).join(' / ')}</summary>
      {item.latest.map((r, index) => (
        <div key={index}>
          <p>{r.conditions}</p>
          {'caseId' in r ? <Summary item={r} /> : <p>{states[r.status]}</p>}
        </div>
      ))}
    </details>
  );
}

function Player({ file }: { file: File }) {
  const [url, set] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(file);
    set(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div className="testPlayer">
      <span>
        {file.name} · {Math.ceil(file.size / 1024)} KiB
      </span>
      <audio controls src={url} />
    </div>
  );
}
export function CapabilityTests({ kind, close }: { kind: Capability; close: () => void }) {
  const [catalog, setCatalog] = useState<TestCatalog>();
  const [mode, setMode] = useState('purpose');
  const [family, setFamily] = useState<string>(kind);
  const [alias, setAlias] = useState('');
  const [purpose, setPurpose] = useState('');
  const [check, setCheck] = useState('');
  const [selected, select] = useState<TestCase[]>([]);
  const [limit, setLimit] = useState(1);
  const [recording, setRecording] = useState<Recording>();
  const [preparing, setPreparing] = useState(false);
  const [step, setStep] = useState<'pick' | 'confirm' | 'run'>('pick');
  const [batch, setBatch] = useState<TestBatch>();
  const [outputs, setOutputs] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lost, setLost] = useState(false);
  const [mic, setMic] = useState<MicAction>();
  const active = useRef<TestRun | undefined>(undefined);
  const epoch = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  async function reload() {
    const version = ++epoch.current;
    setCatalog(undefined);
    setError('');
    setRecording(undefined);
    select([]);
    setLimit(1);
    setStep('pick');
    setOutputs({});
    setBatch(undefined);
    setLost(false);
    try {
      const data = await api('capability-tests');
      if (epoch.current === version) setCatalog(data);
    } catch {
      if (epoch.current === version) setError('读取失败，请刷新重试');
    }
  }
  function stop() {
    void active.current?.stop();
  }
  useEffect(() => {
    void reload();
    const hide = () => {
      if (document.hidden) stop();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', stop);
    return () => {
      stop();
      epoch.current++;
      window.removeEventListener('pagehide', stop);
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [step]);

  const rows = (catalog?.cases ?? []).filter(
    (c) => c.selection === mode && (!family || category(c) === family),
  );
  const visible = rows.filter(
    (c) =>
      (!alias || c.alias === alias) &&
      (!purpose || purpose === c.purpose) &&
      (!check || check === c.caseId),
  );
  const showFile =
    visible.some((c) => c.status === 'recording') || selected.some((c) => c.status === 'recording');
  const needsFile = selected.some((c) => c.status === 'recording');
  function toggle(item: TestCase) {
    const next = selected.includes(item) ? selected.filter((c) => c !== item) : [...selected, item];
    select(next);
    setLimit(Math.max(1, Math.min(limit, next.length)));
  }
  async function choose(file?: File) {
    setRecording(undefined);
    setError('');
    if (!file) return;
    setPreparing(true);
    try {
      setRecording(await identify(file));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setPreparing(false);
    }
  }
  async function send() {
    if (!catalog || active.current || document.hidden) return;
    const run = (active.current = new TestRun(
      setBatch,
      setMic,
      (i, value) => setOutputs((old) => ({ ...old, [i]: value })),
      () => setLost(true),
    ));
    setBusy(true);
    setError('');
    setStep('run');
    try {
      await run.run(catalog.confirmationRef, selected, limit, recording);
    } catch (e: any) {
      setError(e.message || '测试中断，请核对调用日志');
    } finally {
      setBusy(false);
      active.current = undefined;
    }
  }
  async function refreshBatch() {
    try {
      setBatch(await api('capability-tests/' + batch!.batchId));
    } catch {
      setLost(true);
    }
  }
  const pick = step === 'pick',
    confirm = step === 'confirm';
  const invalid =
    !selected.length ||
    preparing ||
    (needsFile && !recording) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > selected.length;
  const list = pick ? visible : selected;
  return (
    <Modal
      title={pick ? '能力测试' : confirm ? '确认发送清单' : '测试进度'}
      wide
      close={() => {
        stop();
        close();
      }}
    >
      <div className="capTests">
        {pick && (
          <div className="testFilters">
            <div className="row">
              {['purpose', 'model'].map((value, i) => (
                <button
                  key={value}
                  aria-pressed={mode === value}
                  className={mode === value ? 'active' : ''}
                  onClick={() => {
                    setMode(value);
                    setAlias('');
                  }}
                >
                  {i ? '指定模型' : '全局用途'}
                </button>
              ))}
              <i />
              <span>{catalog?.source === 'mock' ? '隔离模拟' : '已配置上游'}</span>
              <button disabled={preparing} onClick={reload} title="刷新并清空已选">
                <RefreshCw />
                刷新
              </button>
            </div>
            <div className="testSelects">
              <select
                aria-label="测试类别"
                value={family}
                onChange={(e) => {
                  setFamily(e.target.value);
                  setAlias('');
                  setCheck('');
                  setPurpose('');
                }}
              >
                <option value="">全部类别</option>
                {Object.entries(labels).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label="测试模型"
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
              >
                <option value="">全部模型</option>
                {[...new Set(rows.map((c) => c.alias).filter(Boolean))].map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
              <select
                aria-label="测试用途"
                value={purpose}
                onChange={(e) => {
                  setPurpose(e.target.value);
                  setCheck('');
                }}
              >
                <option value="">全部用途</option>
                {purposes
                  .filter((p) => rows.some((c) => c.purpose === p))
                  .map((p) => (
                    <option key={p} value={p}>
                      {purposeNames[p]}
                    </option>
                  ))}
              </select>
              <select
                aria-label="单项能力"
                value={check}
                onChange={(e) => setCheck(e.target.value)}
              >
                <option value="">全部能力</option>
                {Object.entries(checks)
                  .filter(([id]) =>
                    rows.some((c) => c.caseId === id && (!purpose || purpose === c.purpose)),
                  )
                  .map(([id, [, name]]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </div>
          </div>
        )}
        {confirm && (
          <p className="testWarn">
            按下列顺序逐项发送。每项最多一次，失败或结果不明也占名额。附属请求单独计算，停止无法撤回已受理项。
          </p>
        )}
        {step === 'run' && batch && (
          <div role="status">
            <b>
              {lost ? '进度未知' : batch.stopped ? '已停止后续测试' : busy ? '执行中' : '批次结束'}
            </b>
            <p>
              名额已占 {lost ? '未知' : batch.reservedCalls} / {batch.maxCalls}
              {!lost && (
                <>
                  {' · '}<Counts items={batch.items} />
                </>
              )}
            </p>
          </div>
        )}
        {pick && showFile && (
          <label className="testFile">
            转写样本 · 所选转写项目共用此录音
            <input
              type="file"
              aria-label="转写样本"
              accept=".wav,.mp3"
              disabled={preparing}
              onChange={(e) => choose(e.target.files?.[0])}
            />
          </label>
        )}
        {((pick && showFile) || (confirm && needsFile)) && recording && (
          <Player file={recording.file} />
        )}
        <div className="testList" ref={scroller}>
          {pick && !list.length && (
            <p>{catalog ? '没有匹配的模型或测试项。' : error || '读取测试清单…'}</p>
          )}
          {list.map((item, i) => {
            const checked = selected.includes(item);
            const blocked =
              item.status === 'blocked' || (item.status === 'recording' && !recording);
            const name = checks[item.caseId][1];
            const result = batch?.items[i];
            const conditions = result?.conditions ?? item.conditions;
            return (
              <article
                key={item.targetRef ?? [item.selection, item.caseId, item.alias].join(':')}
                className={checked && pick ? 'chosen' : ''}
              >
                <div className="row">
                  {pick ? (
                    <label className="check">
                      <input
                        type="checkbox"
                        disabled={blocked || (!checked && selected.length >= 32)}
                        checked={checked}
                        onChange={() => toggle(item)}
                      />
                      {name}
                    </label>
                  ) : (
                    <b>
                      {i + 1}. {name}
                    </b>
                  )}
                  <i />
                  {pick && blocked ? (
                    <span className="testWarn">{reason[item.reason]}</span>
                  ) : confirm && i >= limit ? (
                    <span>超出上限 · 不发送</span>
                  ) : (
                    <span>{purposeNames[item.purpose]}</span>
                  )}
                  {confirm && (
                    <button
                      aria-label={'移除' + name}
                      onClick={() => {
                        toggle(item);
                        if (selected.length === 1) setStep('pick');
                      }}
                    >
                      <Trash2 />
                    </button>
                  )}
                </div>
                <p>{target(item)}</p>
                {conditions && conditions !== name && <p>{conditions}</p>}
                {pick && item.targetRef && (
                  <div className="testMore">
                    <details>
                      <summary>预览样本与去向</summary>
                      <Sample item={item} />
                    </details>
                    <History item={item} />
                  </div>
                )}
                {confirm && <Sample item={item} />}
                {result && (
                  <Summary
                    item={
                      lost && ['running', 'pending', 'queued', 'ticket'].includes(result.status)
                        ? {
                            ...result,
                            status: 'unknown',
                            calls: null,
                            polls: null,
                            downloads: null,
                          }
                        : result
                    }
                  />
                )}
                {outputs[i] && <p className="testOutput">{outputs[i]}</p>}
              </article>
            );
          })}
        </div>
        {mic && (
          <div className="row testMic">
            {mic.click ? (
              <button className="primary" onClick={mic.click}>
                {mic.label}
              </button>
            ) : (
              mic.label
            )}
            <span>只核对回复与终稿，不自动播放。</span>
          </div>
        )}
        {error && <strong role="alert">{error}</strong>}
        {lost && (
          <strong role="alert">
            连接或批次已丢失，实际外呼未知。请按请求 ID 核实，勿直接重发。
          </strong>
        )}
        <footer>
          {pick ? (
            <>
              <span>已选 {selected.length} / 32 · 按勾选顺序</span>
              <i />
              <button
                onClick={() => {
                  select([]);
                  setLimit(1);
                }}
              >
                清空
              </button>
              <button className="primary" onClick={() => setStep('confirm')} disabled={invalid}>
                核对清单
              </button>
            </>
          ) : confirm ? (
            <>
              <button onClick={() => setStep('pick')}>
                <ArrowLeft />
                返回选择
              </button>
              <i />
              <label>
                次数上限
                <input
                  type="number"
                  min={1}
                  max={selected.length}
                  value={limit || ''}
                  onChange={(e) => setLimit(Number(e.target.value))}
                />
              </label>
              <button className="primary" disabled={invalid} onClick={send}>
                <Check />
                确认并发送
              </button>
            </>
          ) : (
            <>
              {busy && (
                <button className="testWarn" onClick={stop}>
                  <Square />
                  停止测试
                </button>
              )}
              {!busy && batch && underway(batch) && (
                <button onClick={refreshBatch}>更新进度</button>
              )}
              <i />
              {!busy && <button onClick={reload}>重新选择</button>}
              <button
                onClick={() => {
                  stop();
                  close();
                }}
              >
                {busy ? '停止并关闭' : '关闭'}
              </button>
            </>
          )}
        </footer>
      </div>
    </Modal>
  );
}
