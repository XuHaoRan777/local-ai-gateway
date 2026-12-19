import React, { useState } from 'react';
import {
  Copy,
  Download,
  ImagePlus,
  Expand,
  LoaderCircle,
  TriangleAlert,
  Info,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { ImageViewer } from './ImageViewer';
import { src } from '../../api/studio';
import { pending, statuses } from './status';
import type { Workspace } from '../../hooks/useWorkspace';
import type { ImageEditorState } from './useImageEditor';
import { JobHistory } from './JobHistory';
import { ImageDetails } from './ImageDetails';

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
    [viewing, setViewing] = useState(false),
    [info, setInfo] = useState(false);
  const navigation = {
    index,
    count: j?.results.length || 0,
    step(direction: number) {
      if (j) choose((index + direction + j.results.length) % j.results.length);
    },
  };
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
      {viewing && id && (
        <ImageViewer id={id} navigation={navigation} close={() => setViewing(false)} />
      )}
      {info && j && (
        <ImageDetails
          job={j}
          id={id}
          navigation={navigation}
          close={() => setInfo(false)}
          actions={
            <>
              <button
                disabled={editor.prompt.optimizing}
                onClick={() => {
                  reuse(j);
                  setInfo(false);
                }}
              >
                <RotateCcw />复用参数
              </button>
              <i />
              {id && <button onClick={() => remove(id)}><Trash2 />删除作品</button>}
            </>
          }
        />
      )}
    </>
  );
}
