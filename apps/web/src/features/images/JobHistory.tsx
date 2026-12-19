import React, { useState } from 'react';
import { History, CircleAlert, LoaderCircle } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { src } from '../../api/studio';
import type { Workspace } from '../../hooks/useWorkspace';
import type { Job } from '@gateway/contracts';
import type { ImageEditorState } from './useImageEditor';
import { statuses, pending } from './status';

function JobThumbnail({ job }: { job: Job }) {
  return job.results.length ? (
    <img src={src(job.results[0], true)} />
  ) : pending(job.status) ? (
    <LoaderCircle className="spin" />
  ) : (
    <CircleAlert />
  );
}
export function JobHistory({
  workspace,
  controls,
}: {
  workspace: Workspace;
  controls: ImageEditorState['history'];
}) {
  const [history, showHistory] = useState(false);
  const { jobs, select, hasMore, loadMore } = workspace;
  const { status, setStatus } = controls;
  const more = hasMore ? (
    <button disabled={workspace.nextPage === 'loading'} onClick={loadMore}>
      {workspace.nextPage === 'failed' ? '加载失败，点击重试' : '加载更早记录'}
    </button>
  ) : null;
  return (
    <>
      <button title="任务记录" aria-label="任务记录" onClick={() => showHistory(true)}>
        <History />
      </button>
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
                <JobThumbnail job={j} />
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
    </>
  );
}
