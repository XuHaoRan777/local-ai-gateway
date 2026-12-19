import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  History,
  ChartNoAxesCombined,
  MessagesSquare,
  Speech,
  AudioLines,
  Aperture,
  PenLine,
  Images,
  Settings2,
  ImagePlus,
  Sparkles,
  WandSparkles,
  ArrowUp,
  Layers,
  ChevronDown,
  ChevronUp,
  Undo2,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  X,
  SlidersHorizontal,
  ScanLine,
  Box,
  CircleAlert,
  LoaderCircle,
  Search,
  PanelBottomClose,
  PanelBottomOpen,
  Ratio,
  Maximize,
} from 'lucide-react';
import { api, Modal, pending, src, statuses } from './ui';
import { Settings } from './Settings';
import { Canvas } from './Canvas';
import { Helper } from './Helper';
import type { Job, Cap } from '../../packages/contracts';
import './style.css';
import { Billing } from './billing/Billing';
import { Studio } from './modalities/Studio';
import { kindOf, type Entry } from '../../packages/contracts/catalog';
const blank = {
  prompt: '',
  originalPrompt: '',
  model: '',
  referenceAssetIds: [] as string[],
  aspectRatio: '',
  resolution: '',
  count: 0,
};
const read = () => {
  try {
    return { ...blank, ...JSON.parse(localStorage.getItem('draft') || '{}') };
  } catch {
    return blank;
  }
};
function App() {
  const [history, showHistory] = useState(false),
    [status, setStatus] = useState('');
  const [page, go] = useState(0),
    [trial, setTrial] = useState<Record<string, string>>({}),
    [seed, setSeed] = useState<{ text: string }>(),
    [configs, setConfigs] = useState<{ models: Cap[]; helpers: any[]; catalog: Entry[] }>({
      models: [],
      helpers: [],
      catalog: [],
    }),
    [jobs, setJobs] = useState<Job[]>([]),
    [current, setCurrent] = useState(sessionStorage.getItem('job') || ''),
    [index, choose] = useState(0),
    [draft, setDraft] = useState<typeof blank>(read),
    [strip, setStrip] = useState(true),
    [menu, setMenu] = useState(false),
    [fold, setFold] = useState(false),
    [preview, setPreview] = useState(-1),
    [helper, setHelper] = useState(''),
    [undo, setUndo] = useState<typeof blank>(),
    [toast, setToast] = useState(''),
    [offline, setOffline] = useState(false),
    [pendingSend, setPendingSend] = useState(false),
    [uploading, setUploading] = useState(false),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState(''),
    [over, setOver] = useState(false),
    [pages, paginate] = useState(1);
  const revision = useRef(0),
    timer = useRef(0),
    file = useRef<HTMLInputElement>(null),
    replace = useRef(-1),
    lock = useRef(false),
    last = useRef({ key: '', payload: '' }),
    composition = useRef(false);
  const { models, helpers } = configs,
    refs = draft.referenceAssetIds;
  const model =
    models.find((x) => x.alias === draft.model) ||
    (!draft.model ? models.find((x) => x.primary) || models[0] : undefined);
  const job = jobs.find((x) => x.jobId === current) || jobs[0];
  useEffect(() => {
    if (!current && job) select(job.jobId);
  }, [current, job]);
  useEffect(() => setToast(''), [page]);
  function notify(s: string) {
    setToast(s);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(''), 3600);
  }
  function patch(v: Partial<typeof blank>) {
    setDraft((d) => ({ ...d, ...v }));
  }
  function select(id: string, i = 0) {
    setCurrent(id);
    choose(i);
    sessionStorage.setItem('job', id);
  }
  function refresh() {
    api('models')
      .then(setConfigs)
      .catch(() => setOffline(true));
    void reload();
  }
  async function reload() {
    const version = ++revision.current;
    try {
      const chunks = await Promise.all(
        Array.from({ length: pages }, (_, i) => api('jobs?offset=' + 100 * i)),
      );
      const all = Array.from(new Map((chunks.flat() as Job[]).map((j) => [j.jobId, j])).values());
      if (version !== revision.current) return;
      setJobs(all);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }
  useEffect(() => {
    refresh();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [pages]);
  const active = jobs.some((j) => pending(j.status));
  useEffect(() => {
    const t = setInterval(
      () => {
        if (offline) refresh();
        else void reload();
      },
      active || offline ? 1400 : 10000,
    );
    return () => clearInterval(t);
  }, [active, pages, offline]);
  useEffect(() => {
    localStorage.setItem('draft', JSON.stringify(draft));
  }, [draft]);
  const values = {
    aspectRatio: draft.aspectRatio || model?.defaults.aspectRatio,
    resolution: draft.resolution || model?.defaults.resolution,
    count: draft.count || model?.defaultCount || 1,
  };
  const invalid =
    model &&
    ((values.aspectRatio && !model.aspectRatio.includes(values.aspectRatio)) ||
      (values.resolution && !model.resolution.includes(values.resolution)) ||
      values.count > model.max ||
      values.count < model.min);
  const tooMany = model && refs.length > model.maxReferences;
  async function submit() {
    if (lock.current || composition.current || uploading) return;
    if (!model) {
      if (!models.length) go(2);
      else setMenu(true);
      return;
    }
    if (invalid || tooMany || !draft.prompt.trim()) return notify('请检查参数并填写提示词');
    lock.current = true;
    setPendingSend(true);
    const payload = {
      ...draft,
      ...values,
      model: model.alias,
      operation: refs.length ? 'edit' : 'generate',
      originalPrompt: draft.originalPrompt || draft.prompt,
    };
    const serialized = JSON.stringify(payload);
    if (last.current.payload !== serialized)
      last.current = { key: crypto.randomUUID(), payload: serialized };
    try {
      const { jobId } = await api('images/generations', payload, 'POST', last.current.key);
      last.current.payload = '';
      select(jobId);
      setStrip(true);
      await reload();
    } catch (e: any) {
      notify(e.message);
    } finally {
      setTimeout(() => {
        lock.current = false;
        setPendingSend(false);
      }, 600);
    }
  }
  async function upload(files: File[], at = -1) {
    if (!files.length || uploading) return;
    if (files.length + refs.length - (at >= 0 ? 1 : 0) > 8) return notify('最多 8 张参考图');
    setUploading(true);
    try {
      for (const f of files) {
        if (f.size > 12582912) throw new Error('每张图片最多 12 MB');
        const form = new FormData();
        form.append('file', f);
        const r = await api('assets', form);
        setDraft((d) => {
          const arr = d.referenceAssetIds.slice();
          if (at >= 0) arr[at] = r.assetId;
          else arr.push(r.assetId);
          return { ...d, referenceAssetIds: arr };
        });
      }
      setPreview(-1);
      setFold(false);
    } catch (e: any) {
      notify(e.message);
    } finally {
      setUploading(false);
    }
  }
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (page !== 0 || document.querySelector('dialog[open]')) return;
      const fs = Array.from(e.clipboardData?.files || []);
      if (fs.length) {
        e.preventDefault();
        void upload(fs);
      }
    }
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  });
  function browse(i = -1) {
    replace.current = i;
    file.current?.click();
  }
  function reorder(n: number) {
    const arr = refs.slice();
    arr.splice(preview + n, 0, ...arr.splice(preview, 1));
    patch({ referenceAssetIds: arr });
    setPreview(preview + n);
  }
  function reuse(j: Job) {
    setUndo(draft);
    setDraft({ ...blank, ...j.params });
    go(0);
    setFold(false);
    notify('已复用提示词与参数');
  }
  async function remove(id: string) {
    if (!confirm('删除这张作品？被其他任务引用的文件会保留。')) return;
    try {
      const r = await api('assets/' + id, undefined, 'DELETE');
      if (!r.retained) patch({ referenceAssetIds: refs.filter((x) => x !== id) });
      select('');
      await reload();
      notify(r.retained ? '作品已移除，文件仍被引用' : '已删除');
    } catch (e: any) {
      notify(e.message);
    }
  }
  const params = (
    <>
      <label>
        <Box />
        <select
          aria-label="生图模型"
          value={model?.alias || ''}
          onChange={(e) => patch({ model: e.target.value })}
        >
          {!model && (
            <option value="" disabled>
              选择模型
            </option>
          )}
          {models.map((m) => (
            <option key={m.alias} value={m.alias}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {(['aspectRatio', 'resolution', 'count'] as const).map((k, i) => {
        const options = model
          ? k === 'count'
            ? Array.from({ length: model.max - model.min + 1 }, (_, i) => i + model.min)
            : model[k]
          : [];
        if (!options.length) return null;
        const Icon = [Ratio, Maximize, Layers][i];
        return (
          <label key={k}>
            <Icon />
            <select
              aria-label={['比例', '分辨率', '数量'][i]}
              value={values[k] || ''}
              onChange={(e) => patch({ [k]: i === 2 ? Number(e.target.value) : e.target.value })}
            >
              {options.map((x) => (
                <option key={x} value={x}>
                  {x}
                  {k === 'count' ? ' 张' : x === '自动' ? (i ? '分辨率' : '比例') : ''}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </>
  );
  const cards = jobs
    .flatMap((j) => j.results.map((id, i) => ({ id, j, i })))
    .filter(
      ({ j }) =>
        (!filter || filter === j.params.model) &&
        j.params.prompt.toLowerCase().includes(search.toLowerCase()),
    );
  const more =
    jobs.length >= 100 * pages ? (
      <button onClick={() => paginate(pages + 1)}>加载更早记录</button>
    ) : null;
  return (
    <div className="app">
      <nav>
        <div className="brand">
          <Aperture />
          取景
        </div>
        <div>
          {[0, 3, 4, 5, 1, 6, 2].map((i) => {
            const Icon = [
              PenLine,
              Images,
              Settings2,
              MessagesSquare,
              Speech,
              AudioLines,
              ChartNoAxesCombined,
            ][i];
            return (
              <button key={i} className={i === page ? 'active' : ''} onClick={() => go(i)}>
                <Icon />
                {['图像', '图库', '设置', '文本', '语音合成', '实时语音', '用量'][i]}
              </button>
            );
          })}
        </div>
        <div className="state">
          <em className={offline ? 'off' : ''} />
          {offline ? '连接中断' : '本地服务'}
        </div>
      </nav>
      {(['text', 'speech', 'realtime'] as const).map((mode, i) => (
        <Studio
          key={mode}
          mode={mode}
          active={page === i + 3}
          setup={() => go(2)}
          catalog={configs.catalog}
          preferred={trial[mode]}
          notify={notify}
          sendImage={(s) => {
            if (s.length > 16000) return notify('文本超过提示词长度上限，请选取部分内容');
            if (draft.prompt && !confirm('将替换当前图像提示词，可撤销。继续？')) return;
            setUndo(draft);
            patch({ prompt: s, originalPrompt: '' });
            setFold(false);
            go(0);
          }}
          seed={seed}
          speak={(text) => {
            if (text.length > 4000) return notify('文本超过 4000 字，请分段合成');
            setSeed({ text });
            go(4);
          }}
        />
      ))}
      {page === 6 ? (
        <Billing setup={() => go(2)} />
      ) : page >= 3 ? null : page === 2 ? (
        <Settings
          refresh={refresh}
          notify={notify}
          tryModel={(m) => {
            const kind = kindOf(m);
            setTrial((t) => ({ ...t, [kind]: m.alias }));
            go(kind === 'text' ? 3 : kind === 'speech' ? 4 : 5);
          }}
        />
      ) : page === 1 ? (
        <main className="page gallery">
          <div className="pageHead">
            <h1>图库</h1>
            <i />
            <label className="search">
              <Search />
              <input
                placeholder="搜索提示词"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <select aria-label="筛选模型" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">全部模型</option>
              {[...new Set(jobs.map((j) => j.params.model))].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          {!cards.length && (
            <div className="emptyRow">
              {jobs.length ? '没有符合条件的作品' : '生成完成的作品会保存在这里'}
              <button onClick={() => go(0)}>去创作</button>
            </div>
          )}
          <div className="cards">
            {cards.map(({ id, j, i }) => (
              <button
                key={id}
                onClick={() => {
                  select(j.jobId, i);
                  go(0);
                }}
              >
                <img loading="lazy" src={src(id, true)} />
                <b>{j.params.prompt}</b>
                <span>
                  {j.name} · {new Date(j.created).toLocaleDateString()}
                </span>
              </button>
            ))}
          </div>
          {more}
        </main>
      ) : (
        <main
          className={'workspace' + (over ? ' over' : '')}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            void upload(Array.from(e.dataTransfer.files));
          }}
        >
          <Canvas
            key={job?.jobId || 'empty'}
            job={job}
            index={index}
            choose={choose}
            configured={!!models.length}
            setup={() => go(2)}
            reuse={reuse}
            remove={remove}
            notify={notify}
            add={(id) => {
              if (refs.length >= 8) return notify('最多 8 张');
              patch({ referenceAssetIds: [...refs, id] });
              setFold(false);
              notify('已添加参考图');
            }}
          />
          <div className="dock">
            <div className="strip">
              <button className="quiet" onClick={() => setStrip(!strip)}>
                近期任务 {strip ? <ChevronDown /> : <ChevronUp />}
              </button>
              {strip && (
                <div className="film">
                  {!jobs.length && <span>暂无任务</span>}
                  {jobs.map((j) => (
                    <button
                      key={j.jobId}
                      className={job === j ? 'selected' : ''}
                      title={statuses[j.status] + ' · ' + j.params.prompt}
                      onClick={() => select(j.jobId)}
                    >
                      {j.results.length ? (
                        <img src={src(j.results[0], true)} />
                      ) : pending(j.status) ? (
                        <LoaderCircle className="spin" />
                      ) : (
                        <CircleAlert />
                      )}
                    </button>
                  ))}
                  {more}
                </div>
              )}
              <i />
              <button className="quiet" title="任务记录" onClick={() => showHistory(true)}>
                <History />
                <span>任务记录</span>
              </button>
              <button className="quiet" onClick={() => setFold(!fold)}>
                {fold ? <PanelBottomOpen /> : <PanelBottomClose />}
                {fold ? '展开' : '收起'}编辑器
              </button>
            </div>
            {!fold && (
              <div className="editor">
                <div className="write">
                  <button
                    className="upload"
                    title="添加参考图"
                    onClick={() => browse()}
                    disabled={uploading}
                  >
                    <ImagePlus />
                    {uploading ? '上传中' : '参考图'}
                  </button>
                  <div className="entry">
                    {!!refs.length && (
                      <div className="refs">
                        {refs.map((x, i) => (
                          <button key={i} title={'参考图 ' + (i + 1)} onClick={() => setPreview(i)}>
                            <img src={src(x, true)} />
                          </button>
                        ))}
                      </div>
                    )}
                    <textarea
                      aria-label="提示词"
                      rows={2}
                      value={draft.prompt}
                      placeholder="描述你想创作的画面，或粘贴参考图…"
                      onChange={(e) => patch({ prompt: e.target.value })}
                      onCompositionStart={() => (composition.current = true)}
                      onCompositionEnd={() => (composition.current = false)}
                      onKeyDown={(e) => {
                        if (
                          (e.metaKey || e.ctrlKey) &&
                          e.key === 'Enter' &&
                          !e.nativeEvent.isComposing &&
                          e.keyCode !== 229
                        ) {
                          e.preventDefault();
                          void submit();
                        }
                      }}
                    />
                    <div className="assistant">
                      {[
                        Sparkles,
                        WandSparkles,
                        ...(helpers.some((x) => x.vision) ? [ScanLine] : []),
                      ].map((Icon, i) => {
                        const type = ['帮我写', '优化提示词', '看图写提示词'][i];
                        return (
                          <button
                            key={i}
                            onClick={() =>
                              helpers.length
                                ? setHelper(type)
                                : notify('请在设置中添加辅助模型，手写提示词可直接生成')
                            }
                          >
                            <Icon />
                            {type}
                          </button>
                        );
                      })}
                      {undo && (
                        <button
                          title="撤销"
                          onClick={() => {
                            setDraft(undo);
                            setUndo(undefined);
                          }}
                        >
                          <Undo2 />
                          撤销
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                {(invalid || tooMany || (draft.model && !model)) && (
                  <div className="warning">
                    {tooMany
                      ? '当前模型最多支持 ' + model!.maxReferences + ' 张参考图，请移除或换模型。'
                      : invalid
                        ? '参数与新模型不兼容。'
                        : '所选模型不可用。'}
                    {(invalid || !model) && (
                      <button
                        onClick={() =>
                          patch({ aspectRatio: '', resolution: '', count: 0, model: model?.alias || '' })
                        }
                      >
                        <RefreshCw />
                        使用默认参数
                      </button>
                    )}
                  </div>
                )}
                <div className="actions">
                  {models.length ? (
                    <>
                      <div className="params">{params}</div>
                      <button className="mobile" onClick={() => setMenu(true)}>
                        <SlidersHorizontal />
                        {model?.name || '参数'}
                      </button>
                    </>
                  ) : (
                    <button onClick={() => go(2)}>
                      <Box />
                      添加生图模型
                      <ChevronDown />
                    </button>
                  )}
                  <i />
                  <kbd>Ctrl ↵</kbd>
                  <button
                    className="primary generate"
                    onClick={submit}
                    disabled={
                      pendingSend ||
                      uploading ||
                      !!invalid ||
                      !!tooMany ||
                      (!!model && !draft.prompt.trim())
                    }
                  >
                    {pendingSend ? '提交中' : '生成'}
                    <ArrowUp />
                  </button>
                </div>
              </div>
            )}
          </div>
          <input
            hidden
            type="file"
            ref={file}
            multiple={preview < 0}
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              void upload(Array.from(e.target.files || []), replace.current);
              e.target.value = '';
            }}
          />
          {history && (
            <Modal title="任务记录" close={() => showHistory(false)} wide>
              <label>
                筛选状态
                <select onChange={(e) => setStatus(e.target.value)} value={status}>
                  <option value="">全部</option>
                  {Object.entries(statuses).map(([s, label]) => (
                    <option key={s} value={s}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {jobs
                .filter((j) => !status || j.status === status)
                .map((j) => (
                  <button
                    className="record"
                    key={j.jobId}
                    onClick={() => {
                      select(j.jobId);
                      showHistory(false);
                    }}
                  >
                    {j.results.length ? (
                      <img src={src(j.results[0], true)} />
                    ) : pending(j.status) ? (
                      <LoaderCircle className="spin" />
                    ) : (
                      <CircleAlert />
                    )}
                    <div>
                      <b>
                        {statuses[j.status]} · {j.name}
                      </b>
                      　{new Date(j.created).toLocaleString()} · {j.elapsed}s<p>{j.params.prompt}</p>
                      {j.error && <strong>{j.error}</strong>}
                      {j.status === 'needs_review' && <p>请先核对供应商记录和账单，避免重复扣费。</p>}
                    </div>
                  </button>
                ))}
              {!jobs.some((j) => !status || j.status === status) && <p>暂无匹配的任务</p>}
              {more}
            </Modal>
          )}
          {menu && (
            <Modal title="生成参数" close={() => setMenu(false)}>
              <div className="params drawer">{params}</div>
              <button className="primary" onClick={() => setMenu(false)}>
                完成
              </button>
            </Modal>
          )}
          {refs[preview] && (
            <Modal title={'参考图 ' + (preview + 1)} close={() => setPreview(-1)}>
              <img className="preview" src={src(refs[preview])} />
              <footer>
                <button disabled={!preview} onClick={() => reorder(-1)}>
                  <ChevronLeft />
                  前移
                </button>
                <button disabled={preview === refs.length - 1} onClick={() => reorder(1)}>
                  后移
                  <ChevronRight />
                </button>
                <i />
                <button onClick={() => browse(preview)}>替换</button>
                <button
                  onClick={() => {
                    patch({ referenceAssetIds: refs.filter((_, i) => i !== preview) });
                    setPreview(-1);
                  }}
                >
                  <X />
                  移除
                </button>
              </footer>
            </Modal>
          )}
          {helper && (
            <Helper
              helpers={helper === '看图写提示词' ? helpers.filter((x) => x.vision) : helpers}
              initial={helper}
              prompt={draft.prompt}
              refs={refs}
              close={() => setHelper('')}
              useText={(t, old) => {
                setUndo(draft);
                patch({ prompt: t, originalPrompt: draft.originalPrompt || old });
                setHelper('');
              }}
            />
          )}
        </main>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
