import { StudioAsset } from './StudioAsset';
import React, { useState } from 'react';
import { History, CircleAlert, LoaderCircle, ArrowUpRight } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { src } from '../../api/studio';
import type { Workspace } from '../../hooks/useWorkspace';
import type { Job } from '@gateway/contracts';
import { statuses, pending } from './status';
import { ImageDetails } from './ImageDetails';
import { recordTime } from '../../components/RecordDetails';

function JobThumbnail({ job }: { job: Job }) {
  return job.results.length ? (
    <StudioAsset alt="" src={src(job.results[0], true)} />
  ) : pending(job.status) ? (
    <LoaderCircle className="spin" />
  ) : (
    <CircleAlert />
  );
}

type Props = {
  workspace: Workspace;
  status: string;
  setStatus: (status: string) => void;
  open: (jobId: string, index?: number) => void;
};

export function JobHistory({ workspace, status, setStatus, open }: Props) {
  const [history, showHistory] = useState(false);
  const [selected, inspect] = useState('');
  const [index, choose] = useState(0);
  const { jobs, hasMore, loadMore, nextPage } = workspace;
  const filtered = jobs.filter((job) => !status || job.status === status);
  const viewed = jobs.find((job) => job.jobId === selected);
  const position = viewed?.results[index] ? index : 0;
  return (
    <>
      <button
        className="historyTrigger"
        title="任务记录"
        aria-haspopup="dialog"
        onClick={() => showHistory(true)}
      >
        <History />
        任务记录
      </button>
      {history && (
        <Modal title="任务记录" close={() => showHistory(false)} wide>
          <label className="recordFilter">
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
          <div className="taskList">
            {filtered.map((j) => (
              <div className="record" key={j.jobId}>
                <button
                  className="recordSummary"
                  onClick={() => {
                    choose(0);
                    inspect(j.jobId);
                  }}
                  aria-haspopup="dialog"
                  title="查看任务详情"
                >
                  <JobThumbnail job={j} />
                  <span>
                    <b data-status={j.status}>{statuses[j.status]}</b> · {j.name}
                    <small>
                      {recordTime(j.created)} · {j.elapsed} 秒
                    </small>
                    <span className="recordPrompt">{j.params.prompt}</span>
                    {j.error && <strong>{j.error}</strong>}
                    {j.status === 'needs_review' && (
                      <small>请先核对供应商记录和账单，避免重复扣费。</small>
                    )}
                  </span>
                </button>
                <button className="ink" onClick={() => open(j.jobId)}>
                  在工作台打开
                  <ArrowUpRight />
                </button>
              </div>
            ))}
            {!filtered.length && <p className="emptyRow">暂无匹配的任务</p>}
            {hasMore && (
              <button disabled={nextPage === 'loading'} onClick={loadMore}>
                {nextPage === 'failed' ? '加载失败，点击重试' : '加载更早记录'}
              </button>
            )}
          </div>
          {viewed && (
            <ImageDetails
              job={viewed}
              id={viewed.results[position]}
              navigation={{
                index: position,
                count: viewed.results.length,
                step: (step) =>
                  choose((position + step + viewed.results.length) % viewed.results.length),
              }}
              close={() => inspect('')}
              actions={
                <button className="ink" onClick={() => open(viewed.jobId, position)}>
                  在工作台打开
                  <ArrowUpRight />
                </button>
              }
            />
          )}
        </Modal>
      )}
    </>
  );
}
