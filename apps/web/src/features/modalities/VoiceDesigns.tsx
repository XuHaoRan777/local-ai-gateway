import React, { useLayoutEffect, useRef, useState } from 'react';
import { Download, Headphones, Plus, RotateCw, Square, Trash2 } from 'lucide-react';
import type { Entry } from '@gateway/contracts/catalog';
import type {
  StudioDesign, StudioDesignCatalog, VoiceDesignCreated, VoiceDesignDetail,
} from '@gateway/contracts/voice-designs';
import { studioFetch } from '../../api/access';
import { timestamp } from '../billing/format';
import './voice-designs.css';

const root = '/studio/voice-designs';
const states = {
  creating: '创建中', pending: '审核中', ready: '审核通过', rejected: '审核未通过',
  unavailable: '已过期或不存在', failed: '创建失败', unknown: '结果不明', deleted: '本地已停用',
};
const deletions = {
  not_requested: '未请求', not_sent: '未发送', pending: '删除中', failed: '删除失败',
  deleted: '已删除', unknown: '结果不明',
};
const stages = {
  validation: '输入校验', selection: '模型选择', upstream: '厂商调用',
  polling: '任务轮询', result: '结果处理', gateway: '网关处理',
};
const progress = {
  not_sent: '确定未发出', possible: '可能已受理', rejected: '明确拒绝', received: '已收到结果',
};
type Trace = Pick<VoiceDesignDetail, 'originalRequestId' | 'diagnostic'> & { query: string | null };
type Job = '读取' | '创建' | '核对' | '刷新' | '删除' | '合成';
type Props = { entries: Entry[]; lock: (v: boolean) => void; setup: () => void };

function Player({ blob, id }: { blob: Blob; id?: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [url, setUrl] = useState('');
  useLayoutEffect(() => {
    const element = audio.current!;
    const src = URL.createObjectURL(blob);
    setUrl(src);
    return () => {
      element.pause();
      element.removeAttribute('src');
      element.load();
      URL.revokeObjectURL(src);
    };
  }, [blob]);
  return (
    <div className="designPlayer">
      <span>{id ? '整段合成' : '本次预览'}</span>
      <audio aria-label={id ? '合成音频' : '音色预览'} ref={audio} controls src={url || undefined} />
      {id && url && <a href={url} download={'speech-' + id + '.wav'}><Download />下载 WAV</a>}
    </div>
  );
}

export function VoiceDesigns({ entries, lock, setup }: Props) {
  const [catalog, setCatalog] = useState<StudioDesignCatalog>({ targets: [], designs: [] });
  const [id, select] = useState('');
  const [model, choose] = useState('');
  const [prompt, describe] = useState('');
  const [previewText, script] = useState('');
  const [input, type] = useState('');
  const [preview, setPreview] = useState<Blob>();
  const [clip, setClip] = useState<Blob>();
  const [trace, setTrace] = useState<Trace>();
  const [error, fail] = useState('');
  const [job, setJob] = useState<Job>();
  const pending = useRef<AbortController | null>(null);
  const row = catalog.designs.find(d => d.id === id);
  const target = catalog.targets.find(t => t.alias === model);
  const deleted = row?.status === 'deleted';
  const canRefresh = row?.targetRef && (deleted ? row.remoteDeletion === 'unknown' :
    row.status !== 'creating' && row.status !== 'failed');
  const canDelete = !deleted || (row?.targetRef && ['not_sent', 'failed'].includes(row.remoteDeletion));
  const allowed = (s: string, min: number, max: number) =>
    !!s.trim() && [...s].length >= min && [...s].length <= max;
  const valid = !!target?.targetRef && allowed(prompt, 1, 500) && allowed(previewText, 15, 200);
  const busy = !!job;

  function clearMedia() {
    setPreview(undefined);
    setClip(undefined);
  }
  function show(next: string) {
    select(next);
    clearMedia();
    setTrace(undefined);
    fail('');
    type('');
  }
  function update(entry: StudioDesign) {
    setCatalog(c => ({ ...c, designs: [entry, ...c.designs.filter(d => d.id !== entry.id)] }));
  }

  // 只有显式点击才产生厂商请求。离开此页后，先前的异步结果不能写回。
  async function run(action: Job, item = id) {
    if (pending.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    lock(true);
    setJob(action);
    fail('');
    const create = action === '创建';
    const speech = action === '合成';
    const read = action === '读取' || action === '核对';
    const ref = create ? target?.targetRef : row?.targetRef;
    const body = create ? { id: item, model, prompt, previewText } : speech ? { input } : undefined;
    try {
      if (speech) setClip(undefined);
      if (action === '删除') clearMedia();
      const suffix = action === '刷新' ? '/refresh' : speech ? '/speech' : '';
      const url = create || action === '读取' ? root : root + '/' + item + suffix;
      const res = await studioFetch(url, {
        signal,
        method: read ? 'GET' : action === '删除' ? 'DELETE' : 'POST',
        headers: {
          ...(!read && ref ? { 'X-Studio-Target': ref } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const { message, code } = await res.json();
        throw new Error(message + '（' + code + '）');
      }
      if (speech) {
        const audio = await res.blob();
        signal.throwIfAborted();
        setClip(audio);
        return;
      }
      const data = await res.json();
      signal.throwIfAborted();
      if (action === '读取') {
        setCatalog(data);
        choose('');
        clearMedia();
        setTrace(undefined);
      } else if (create) {
        const { design, preview }: VoiceDesignCreated = data;
        update(design);
        describe('');
        script('');
        if (design.status !== 'deleted') {
          const bytes = Uint8Array.from(atob(preview.base64), c => c.charCodeAt(0));
          setPreview(new Blob([bytes], { type: 'audio/wav' }));
        }
      } else {
        if (action === '核对') {
          setTrace({ originalRequestId: data.originalRequestId, diagnostic: data.diagnostic,
            query: res.headers.get('X-Request-Id') });
        }
        if (data.status === 'deleted' || data.targetRef !== row?.targetRef) clearMedia();
        update(data);
      }
    } catch (e) {
      if (pending.current !== controller) return;
      if (action === '删除' || action === '刷新') {
        // 删除或刷新可能已经提交。丢弃旧列表项，切换选择也不能重新启用旧操作。
        setCatalog(c => ({ ...c, designs: c.designs.filter(d => d.id !== item) }));
        setTrace(undefined);
        clearMedia();
      }
      const message = signal.aborted ? '已取消合成，厂商可能已受理并计费。' :
        e instanceof TypeError ? '连接中断，请核对调用记录。' : (e as Error).message;
      fail(message + (create ? ' 请按下方 ID 核对本地记录，勿重复创建。' :
        action === '删除' || action === '刷新' ? ' 请先核对本地记录。' : ''));
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setJob(undefined);
        lock(false);
      }
    }
  }

  useLayoutEffect(() => {
    void run('读取');
    return () => {
      pending.current?.abort();
      pending.current = null;
      lock(false);
    };
  }, []);

  function create() {
    if (!valid || pending.current || !confirm(
      '将声音描述和试听文本发送至阿里百炼北京（' + model + '）并由厂商保存。创建免费，后续合成按厂商计费。确认创建？',
    )) return;
    const next = crypto.randomUUID();
    show(next);
    void run('创建', next);
  }

  function remove() {
    if (!row || pending.current) return;
    const effect = row.targetRef
      ? '将尝试在阿里百炼北京删除原音色，结果请单独核对。'
      : '原目标不可用，本次仅停用本地音色，不向厂商发送删除请求。';
    if (confirm('音色 ' + id + ' 将永久停用，已受理的合成仍可能完成并计费。' + effect))
      void run('删除');
  }

  return (
    <section className="voiceDesigns" aria-label="文字设计音色">
      <div className="designIndex">
        <div className="row">
          <button className={!id ? 'active' : ''} disabled={busy} onClick={() => show('')}>
            <Plus />新建设计
          </button>
          <i />
          <button aria-label="重读本地列表" title="重读本地列表，不查询厂商"
            disabled={busy} onClick={() => run('读取')}><RotateCw /></button>
        </div>
        <h3>工作台音色 · {catalog.designs.length}</h3>
        {!catalog.designs.length && <p>{busy ? '读取中…' : '尚无本地记录'}</p>}
        <div className="designList">
          {catalog.designs.map(d => (
            <button key={d.id} disabled={busy} aria-pressed={d.id === id}
              aria-label={'选择音色 ' + d.id} title={d.id} onClick={() => show(d.id)}>
              <span>{d.id.slice(0, 8)} · {states[d.status]}</span>
              <small>{d.alias}</small>
              <small>{timestamp(d.createdAt)}</small>
            </button>
          ))}
        </div>
      </div>
      <div className="designEditor">
        {error && <strong role="alert">{error}</strong>}
        {!id ? (
          <>
            <h2>用文字设计音色</h2>
            <label>发送目标
              <select aria-label="音色设计模型" disabled={busy} value={model} onChange={e => choose(e.target.value)}>
                <option value="">选择百炼北京模型</option>
                {catalog.targets.map(t => {
                  const name = entries.find(e => e.alias === t.alias)?.name;
                  return <option key={t.alias} value={t.alias}>{name && name !== t.alias ? name + ' · ' : ''}{t.alias}</option>;
                })}
              </select>
            </label>
            {!busy && !catalog.targets.length && (
              <p>需要已启用的百炼北京 Qwen TTS 独立连接，型号为 qwen-audio-3.1-tts-plus。
                <button className="ink" onClick={setup}>查看模型设置</button>
              </p>
            )}
            <label>声音描述 <span>{[...prompt].length} / 500</span>
              <textarea aria-label="声音描述" disabled={busy} value={prompt} onChange={e => describe(e.target.value)}
                placeholder="用中文或英文描述音色、节奏和语气，例如温和清晰的成年讲解员，语速自然。" />
            </label>
            <label>试听文本 <span>{[...previewText].length} / 200</span>
              <textarea aria-label="试听文本" disabled={busy} value={previewText} onChange={e => script(e.target.value)}
                placeholder="输入 15 至 200 个中英文字符，作为本次预览的朗读内容。" />
            </label>
            <p>阿里百炼北京将保存声音描述和试听文本。创建免费，后续合成按厂商计费。音色仅供本工作台使用。</p>
            <button className="primary" disabled={!valid || busy} onClick={create}>创建并预览</button>
          </>
        ) : (
          <>
            <div className="row">
              <h2>{row ? states[row.status] : job === '创建' ? '正在创建' : '待核对'}</h2>
              <i />
              {canRefresh && <button disabled={busy} onClick={() => run('刷新')}>
                <RotateCw />{deleted ? '核对远端状态' : '刷新审核状态'}
              </button>}
              {row && canDelete && <button className="removeDesign" disabled={busy} onClick={remove}>
                <Trash2 />{deleted ? '再次删除远端' : row.targetRef ? '删除音色' : '仅停用本地'}
              </button>}
            </div>
            <div className="designMeta">
              <div>音色 ID　<code>{id}</code></div>
              {row && <>
                <p>{row.alias} · 创建于 {timestamp(row.createdAt)} · {row.checkedAt ? '最近核实 ' + timestamp(row.checkedAt) : '尚未核实'}</p>
                {!row.targetRef && <p>原模型或连接不可用，无法联系厂商。请在设置中核对原目标。</p>}
                {deleted && <p role="status">本地已永久停用 · 厂商删除结果为{deletions[row.remoteDeletion]}</p>}
              </>}
              <button className="ink" disabled={busy} onClick={() => run('核对')}>核对本地记录</button>
              {trace && <div>
                <p>创建请求 ID　{trace.originalRequestId}</p>
                <p>本次查询 ID　{trace.query || '未知'}</p>
                {trace.diagnostic ? <p>
                  {stages[trace.diagnostic.stage]} · {progress[trace.diagnostic.upstreamState]}
                  {trace.diagnostic.duplicateChargeRisk && ' · 可能重复计费'} · 请勿直接重建
                </p> : row?.status === 'ready' ? null : <p>暂无失败诊断，请按原 ID 核对，勿重复创建。</p>}
              </div>}
            </div>
            {preview && <Player blob={preview} />}
            {row?.status === 'pending' && <p>预览仅供本次回放。请主动刷新审核状态，通过后才能按 ID 合成。</p>}
            {row?.status === 'unknown' && <p>创建或审核结果不明，请先核对原请求，勿重复创建。</p>}
            {row?.remoteDeletion === 'unknown' && <p>尚未证实厂商已删除。核实原音色仍存在后才可再次删除。</p>}
            {row?.available && row.targetRef && <>
              <label>朗读文本 <span>{[...input].length} / 4000</span>
                <textarea aria-label="设计音色朗读文本" value={input} readOnly={busy}
                  placeholder="输入要用这个音色朗读的内容…" onChange={e => type(e.target.value)} />
              </label>
              <div className="row">
                <p>发送至阿里百炼北京 · {row.alias} · 按厂商计费</p>
                <i />
                {job === '合成'
                  ? <button onClick={() => pending.current?.abort()}><Square />取消合成</button>
                  : <button className="primary" disabled={busy || !allowed(input, 1, 4000)}
                      onClick={() => run('合成')}><Headphones />合成试听</button>}
              </div>
              {clip && <Player blob={clip} id={id} />}
            </>}
            {busy && <p role="status">正在{job}，请稍候…</p>}
          </>
        )}
      </div>
    </section>
  );
}
