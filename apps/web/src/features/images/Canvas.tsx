import { StudioAsset, StudioDownload } from './StudioAsset';
import React, { useState } from 'react';
import {
  CircleCheck,
  Copy,
  Download,
  ImagePlus,
  Expand,
  LoaderCircle,
  TriangleAlert,
  Info,
  RotateCcw,
} from 'lucide-react';
import { ImageViewer } from './ImageViewer';
import { src } from '../../api/studio';
import { pending, statuses } from './status';
import type { Workspace } from '../../hooks/useWorkspace';
import type { ImageEditorState } from './useImageEditor';
import { ImageDetails, ArtworkActions } from './ImageDetails';
import { displayOption } from './ImageParameter';

type Props = { workspace: Workspace; editor: ImageEditorState; notify: (msg: string) => void };
export function Canvas({ workspace, editor, notify }: Props) {
  const { job, choose, restoring } = workspace;
  const index = job?.results[workspace.index] ? workspace.index : 0;
  const id = job?.results[index];
  const [viewing, setViewing] = useState(false);
  const [info, setInfo] = useState(false);
  const [failed, setFailed] = useState('');
  const navigation = {
    index,
    count: job?.results.length || 0,
    step(direction: number) {
      if (job?.results.length)
        choose((index + direction + job.results.length) % job.results.length);
    },
  };
  const working = job && pending(job.status);
  const problem = job && (job.status === 'failed' || job.status === 'needs_review');
  const { add, max, refs, uploading } = editor.references;
  const canAdd = refs.length < max && !uploading;
  return (
    <div className="resultPanel">
      <div className="previewHeading">
        <h2>任务预览</h2>
        {job && (
          <>
            <span role="status" className="jobStatus" data-status={job.status}>
              {working ? (
                <LoaderCircle className="spin" />
              ) : problem ? (
                <TriangleAlert />
              ) : (
                <CircleCheck />
              )}
              {statuses[job.status]}
            </span>
            <div className="previewMeta">
              <span>{job.name}</span>
              {job.params.aspectRatio && <span>{displayOption(job.params.aspectRatio)}</span>}
              {job.params.resolution && <span>{displayOption(job.params.resolution)}</span>}
              <span>{job.params.count ?? 1} 张</span>
              <span>{job.elapsed} 秒</span>
              <time dateTime={job.created}>
                {new Date(job.created).toLocaleString('zh-CN', {
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
            </div>
          </>
        )}
      </div>
      <div className="previewFrame">
        {id && failed !== id ? (
          <button
            className="artButton"
            aria-label="放大查看生成结果"
            onClick={() => setViewing(true)}
          >
            <StudioAsset key={id} alt="生成结果" src={src(id)} onError={() => setFailed(id)} />
          </button>
        ) : (
          <div className="canvasMessage" role="status">
            {id ? (
              <>
                <TriangleAlert />
                <p>图片加载失败</p>
                <button onClick={() => setFailed('')}>重新加载</button>
              </>
            ) : problem ? (
              <>
                <TriangleAlert />
                <b>{statuses[job.status]}</b>
                <p>{job.error}</p>
                {job.status === 'needs_review' ? (
                  <p>请先核对供应商记录和账单，避免重复扣费。</p>
                ) : (
                  <button className="ink" disabled={editor.busy} onClick={() => editor.submit(job)}>
                    <RotateCcw />
                    重试
                  </button>
                )}
              </>
            ) : working || restoring ? (
              <>
                <LoaderCircle className="spin" />
                {working ? statuses[job.status] : '正在读取当前任务…'}
              </>
            ) : (
              <>
                <ImagePlus />
                <b>画布待命</b>
                <p>创建任务后显示结果。</p>
              </>
            )}
          </div>
        )}
      </div>
      {id && job?.error && <strong role="alert">{job.error}</strong>}
      {job && job.results.length > 1 && (
        <div className="resultTiles">
          {job.results.map((asset, n) => (
            <button
              key={asset}
              aria-label={'查看第 ' + (n + 1) + ' 张生成结果'}
              aria-pressed={index === n}
              onClick={() => choose(n)}
            >
              <StudioAsset alt="" src={src(asset, true)} />
            </button>
          ))}
          <span>
            {index + 1}/{job.results.length}
          </span>
        </div>
      )}
      {job && (
        <div className="previewTools">
          {id && (
            <button onClick={() => setViewing(true)}>
              <Expand />
              放大查看
            </button>
          )}
          <button title="作品详情" onClick={() => setInfo(true)}>
            <Info />
            作品详情
          </button>
          <button
            title="复制提示词"
            onClick={() =>
              navigator.clipboard.writeText(job.params.prompt).then(
                () => notify('已复制提示词'),
                () => notify('请在作品详情中手动复制'),
              )
            }
          >
            <Copy />
            复制提示词
          </button>
          {id && (
            <>
              <button title="用作参考图" onClick={() => add(id)} disabled={!canAdd}>
                <ImagePlus />
                用作参考图
              </button>
              <StudioDownload title="下载原图" href={src(id) + '?download=1'} download>
                <Download />
                下载原图
              </StudioDownload>
            </>
          )}
        </div>
      )}
      {viewing && id && (
        <ImageViewer id={id} navigation={navigation} close={() => setViewing(false)} />
      )}
      {info && job && (
        <ImageDetails
          job={job}
          id={id}
          navigation={navigation}
          close={() => setInfo(false)}
          actions={
            <ArtworkActions job={job} id={id} editor={editor} close={() => setInfo(false)} />
          }
        />
      )}
    </div>
  );
}
