import React, { useRef, useState } from 'react';
import {
  Scan,
  Minus,
  Plus,
  Copy,
  Download,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Expand,
  LoaderCircle,
  TriangleAlert,
  Info,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { Modal } from '../../components/Modal';
import { src } from '../../api/studio';
import { pending, statuses } from './status';
import type { Workspace } from '../../hooks/useWorkspace';
import type { ImageEditorState } from './useImageEditor';
import { JobHistory } from './JobHistory';

function previewRatio(label = '') {
  const match = label.match(/(\d+)\s*[:：x×/]\s*(\d+)/i);
  if (!match) return 1;
  const ratio = Number(match[1]) / Number(match[2]);
  return ratio > 0 && Number.isFinite(ratio) ? ratio : 1;
}

type Props = { workspace: Workspace; editor: ImageEditorState; notify: (msg: string) => void };
export function Canvas({ workspace, editor, notify }: Props) {
  const { job: j, choose } = workspace;
  const { values, model, reuse, remove, busy, submit } = editor;
  const { add } = editor.references;
  const index = j?.results[workspace.index] ? workspace.index : 0;
  const ratio = previewRatio(j ? j.params.aspectRatio : values.aspectRatio);
  const id = j?.results[index],
    img = useRef<HTMLImageElement>(null),
    [viewing, setViewing] = useState(false),
    [zoom, setZoom] = useState(0),
    [xy, move] = useState([0, 0]),
    [info, setInfo] = useState(false);
  const drag = useRef<number[]>([]);
  function scale(n: number) {
    if (n === 0) {
      setZoom(0);
      move([0, 0]);
      return;
    }
    const el = img.current;
    if (!el) return;
    setZoom(Math.max(0.05, Math.min(6, n === 1 ? 1 : (zoom || el.width / el.naturalWidth) * n)));
  }
  function step(n: number) {
    if (j) {
      choose((index + n + j.results.length) % j.results.length);
      scale(0);
    }
  }
  return (
    <>
      <div className="imagePanel resultPanel">
        <div className="panelHeading">
          <ImagePlus />
          <h2>任务预览</h2>
          <i />
          {j && (
            <>
              <button
                title="复制提示词"
                onClick={() =>
                  navigator.clipboard.writeText(j.params.prompt).then(() => notify('已复制提示词'))
                }
              >
                <Copy />
              </button>
              {id && (
                <>
                  <button title="用作参考图" onClick={() => add(id)}>
                    <ImagePlus />
                  </button>
                  <a title="下载原图" href={src(id) + '?download=1'} download>
                    <Download />
                  </a>
                </>
              )}
              <button title="作品详情" onClick={() => setInfo(true)}>
                <Info />
              </button>
            </>
          )}
          <JobHistory workspace={workspace} controls={editor.history} />
        </div>
        <div className="previewBody">
          <div className="previewArea">
            <div
              className="previewFrame"
              style={{ aspectRatio: ratio, width: 'min(100%, ' + ratio * 100 + 'cqh)' }}
            >
              {id ? (
                <button
                  className="artButton"
                  aria-label="放大查看生成结果"
                  onClick={() => setViewing(true)}
                >
                  <img alt="生成结果" src={src(id)} />
                  <Expand />
                </button>
              ) : j && pending(j.status) ? (
                <div className="canvasMessage" role="status">
                  <LoaderCircle className="spin" />
                  <div>{statuses[j.status]}</div>
                  <p>
                    {[
                      j.name,
                      j.params.aspectRatio,
                      j.params.resolution,
                      (j.params.count || 1) + ' 张',
                      '已等待 ' + j.elapsed + ' 秒',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              ) : (
                <div className="canvasMessage" role="status">
                  {j ? <TriangleAlert className="failure" /> : <ImagePlus />}
                  <div>{j ? statuses[j.status] : '画布待命'}</div>
                  <p>{j ? j.error : '创建任务后显示结果。'}</p>
                  {j?.status === 'needs_review' && <p>请先核对供应商记录和账单，避免重复扣费。</p>}
                  {j?.status === 'failed' && (
                    <button className="optimize" disabled={busy} onClick={() => submit(j)}>
                      <RotateCcw />
                      重试
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          {id && j?.error && <strong>{j.error}</strong>}
          {j && j.results.length > 1 && (
            <div className="resultTiles">
              {j.results.map((asset, n) => (
                <button
                  key={asset}
                  aria-label={'查看第 ' + (n + 1) + ' 张生成结果'}
                  aria-pressed={index === n}
                  onClick={() => choose(n)}
                >
                  <img alt="" src={src(asset, true)} />
                </button>
              ))}
            </div>
          )}
          <div className="previewFooter">
            <span>
              {j
                ? new Date(j.created).toLocaleString('zh-CN', {
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '未创建'}
            </span>
            <i />
            {j && j.results.length > 1 && (
              <span>
                {index + 1}/{j.results.length}
              </span>
            )}
            {j && (
              <span className="jobStatus" data-status={j.status}>
                {statuses[j.status]}
              </span>
            )}
            <span>{j?.name || model?.name || '未选择模型'}</span>
          </div>
        </div>
      </div>
      {viewing && id && j && (
        <Modal
          title="查看原图"
          wide
          close={() => {
            setViewing(false);
            scale(0);
          }}
        >
          <div className="fullArt">
            <img
              alt="生成结果"
              key={id}
              ref={img}
              className="art"
              src={src(id)}
              draggable={false}
              style={
                zoom
                  ? {
                      width: (img.current?.naturalWidth || 1) * zoom,
                      maxWidth: 'none',
                      maxHeight: 'none',
                      transform: 'translate(' + xy[0] + 'px,' + xy[1] + 'px)',
                      cursor: 'grab',
                    }
                  : {}
              }
              onWheel={(e) => scale(e.deltaY > 0 ? 0.88 : 1.14)}
              onDoubleClick={() => scale(zoom ? 0 : 1)}
              onPointerDown={(e) => {
                if (zoom) {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  drag.current = [e.clientX - xy[0], e.clientY - xy[1]];
                }
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId))
                  move([e.clientX - drag.current[0], e.clientY - drag.current[1]]);
              }}
            />
          </div>
          <footer>
            {j.results.length > 1 && (
              <>
                <button title="上一张" onClick={() => step(-1)}>
                  <ChevronLeft />
                </button>
                {index + 1} / {j.results.length}
                <button title="下一张" onClick={() => step(1)}>
                  <ChevronRight />
                </button>
              </>
            )}
            <i />
            <div className="zoom">
              <button title="缩小" onClick={() => scale(0.8)}>
                <Minus />
              </button>
              <button title="原始大小" onClick={() => scale(1)}>
                {zoom ? Math.round(zoom * 100) + '%' : '适应'}
              </button>
              <button title="放大" onClick={() => scale(1.25)}>
                <Plus />
              </button>
              <button title="适应窗口" onClick={() => scale(0)}>
                <Scan />
              </button>
            </div>
          </footer>
        </Modal>
      )}
      {info && j && (
        <Modal title="作品详情" close={() => setInfo(false)}>
          <p>
            {j.name} · {j.params.model} · {new Date(j.created).toLocaleString()} · {j.elapsed}s
          </p>
          <h3>原始提示词</h3>
          <p className="prose">{j.params.originalPrompt || j.params.prompt}</p>
          <h3>最终提示词</h3>
          <p className="prose">{j.params.prompt}</p>
          <p>
            {[j.params.aspectRatio, j.params.resolution, j.params.count + ' 张']
              .filter(Boolean)
              .join(' · ')}
          </p>
          {!!Object.keys(j.usage).length && <p>实际用量　{JSON.stringify(j.usage)}</p>}
          {!!j.params.referenceAssetIds.length && (
            <>
              <h3>参考图</h3>
              <div className="refs">
                {j.params.referenceAssetIds.map((x, i) => (
                  <a key={i} href={src(x)} target="_blank">
                    <img src={src(x, true)} />
                  </a>
                ))}
              </div>
            </>
          )}
          <footer>
            <button
              disabled={editor.prompt.optimizing}
              onClick={() => {
                reuse(j);
                setInfo(false);
              }}
            >
              <RotateCcw />
              复用参数
            </button>
            <i />
            {id && (
              <button onClick={() => remove(id)}>
                <Trash2 />
                删除作品
              </button>
            )}
          </footer>
        </Modal>
      )}
    </>
  );
}
