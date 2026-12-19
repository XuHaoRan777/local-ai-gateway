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
  ArrowRight,
  LoaderCircle,
  TriangleAlert,
  Info,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { Modal } from '../../components/Modal';
import { src } from '../../api/studio';
import { pending, statuses } from './status';
import type { Job } from '@gateway/contracts';
export function Empty({ configured, setup }: { configured: boolean; setup: () => void }) {
  return (
    <div className="empty">
      <svg
        viewBox="0 0 150 110"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeLinecap="round"
        aria-hidden
      >
        <path d="M12 29V14h15m96 0h15v15m0 52v15h-15m-96 0H12V81" stroke="#a6a5a0" />
        <g transform="rotate(-10 69 54)">
          <rect x="36" y="24" width="71" height="56" rx="4" fill="#e0dfda" stroke="#989792" />
        </g>
        <g transform="rotate(7 80 55)">
          <rect x="44" y="25" width="73" height="59" rx="4" fill="#fff" stroke="#565651" />
          <circle cx="96" cy="43" r="7" stroke="none" fill="var(--ink)" />
          <path d="M51 69l19-22 22 23M84 61l10-8 16 16" stroke="#555550" strokeWidth="2.4" />
          <path d="M52 76h57" stroke="#c4c2bd" />
        </g>
      </svg>
      <h2>{configured ? '从一句描述开始' : '添加第一个生图模型'}</h2>
      <p>
        {configured
          ? '在下方写提示词，也可以拖入参考图'
          : '在「设置 → 图像」新增模型，填写完整地址或粘贴旧配置'}
      </p>
      {!configured && (
        <button className="ink" onClick={setup}>
          前往设置 <ArrowRight />
        </button>
      )}
    </div>
  );
}
type Props = {
  job?: Job;
  index: number;
  choose: (i: number) => void;
  configured: boolean;
  setup: () => void;
  reuse: (j: Job) => void;
  add: (id: string) => void;
  remove: (id: string) => void;
  notify: (s: string) => void;
};
export function Canvas({ job: j, index, choose, configured, setup, reuse, add, remove, notify }: Props) {
  const id = j?.results[index],
    img = useRef<HTMLImageElement>(null),
    area = useRef<HTMLDivElement>(null),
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
      <div className="tools">
        <div>
          {j ? (
            <>
              <button title="作品详情" onClick={() => setInfo(true)}>
                <Info />
                {j.name}
              </button>
              <span className="jobStatus">
                {statuses[j.status]} · {j.elapsed}s
              </span>
            </>
          ) : (
            <span>创作画布</span>
          )}
        </div>
        <div className="zoom">
          <button disabled={!id} title="缩小" onClick={() => scale(0.8)}>
            <Minus />
          </button>
          <button disabled={!id} title="原始大小" onClick={() => scale(1)}>
            {zoom ? Math.round(zoom * 100) + '%' : '适应'}
          </button>
          <button disabled={!id} title="放大" onClick={() => scale(1.25)}>
            <Plus />
          </button>
          <button disabled={!id} title="适应窗口" onClick={() => scale(0)}>
            <Scan />
          </button>
        </div>
        <div>
          <button
            title="复制提示词"
            disabled={!j}
            onClick={() =>
              navigator.clipboard.writeText(j!.params.prompt).then(() => notify('已复制提示词'))
            }
          >
            <Copy />
          </button>
          <button title="用作参考图" disabled={!id} onClick={() => add(id!)}>
            <ImagePlus />
            <span>用作参考</span>
          </button>
          {id ? (
            <a title="下载原图" href={src(id) + '?download=1'} download>
              <Download />
              <span>下载</span>
            </a>
          ) : (
            <button disabled>
              <Download />
              <span>下载</span>
            </button>
          )}
        </div>
      </div>
      <div className="viewport" ref={area}>
        {!j ? (
          <Empty configured={configured} setup={setup} />
        ) : id ? (
          <>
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
            {j.results.length > 1 && (
              <div className="switch">
                <button title="上一张" onClick={() => step(-1)}>
                  <ChevronLeft />
                </button>
                {index + 1} / {j.results.length}
                <button title="下一张" onClick={() => step(1)}>
                  <ChevronRight />
                </button>
              </div>
            )}
            {j.error && <p className="warn">{j.error}</p>}
          </>
        ) : (
          <div className="empty">
            {pending(j.status) ? <LoaderCircle className="spin" /> : <TriangleAlert />}
            <h2>
              {statuses[j.status]} · {j.elapsed}s
            </h2>
            <p>{j.error || '可以继续编辑和提交下一份提示词'}</p>
            {!pending(j.status) && <button onClick={() => reuse(j)}>复用参数</button>}
          </div>
        )}
      </div>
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
