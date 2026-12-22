import { StudioAsset } from './StudioAsset';
import React, { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { src } from '../../api/studio';
import { JobHistory } from './JobHistory';
import type { ImageEditorState } from './useImageEditor';
import { ArtworkActions, ImageDetails } from './ImageDetails';
import type { Workspace } from '../../hooks/useWorkspace';
import type { Job } from '@gateway/contracts';

type Card = { id: string; j: Job };

function HistoryDetails({
  workspace,
  cards,
  index,
  view,
  editor,
}: {
  editor: ImageEditorState;
  workspace: Workspace;
  cards: Card[];
  index: number;
  view: (id: string) => void;
}) {
  const { hasMore, nextPage, loadMore } = workspace;
  const [waiting, wait] = useState<-1 | 0 | 1>(0);
  const { id, j } = cards[index];

  function step(direction: -1 | 1) {
    const next = index + direction;
    if (!cards[next] && hasMore) {
      wait(direction);
      void loadMore();
      return;
    }
    wait(0);
    view(cards[(next + cards.length) % cards.length].id);
  }

  // 过滤后整页都可能没有匹配项。继续找下一张，翻过首张则找最后一张。
  useEffect(() => {
    if (!waiting || nextPage === 'loading') return;
    if (nextPage === 'failed') wait(0);
    else step(waiting);
  });

  return (
    <ImageDetails
      job={j}
      id={id}
      navigation={{
        index,
        count: cards.length,
        more: hasMore,
        loading: !!waiting,
        failed: nextPage === 'failed',
        step,
      }}
      close={() => view('')}
      actions={<ArtworkActions job={j} id={id} editor={editor} close={() => view('')} />}
    />
  );
}

export function Gallery({
  active,
  editor,
  workspace,
  openImage,
}: {
  active: boolean;
  editor: ImageEditorState;
  workspace: Workspace;
  openImage: () => void;
}) {
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [viewing, view] = useState('');
  if (!active) return null;
  const { jobs, hasMore, loadMore, nextPage } = workspace;
  const cards = jobs
    .flatMap((j) => j.results.map((id) => ({ id, j })))
    .filter(
      ({ j }) =>
        (!filter || filter === j.params.model) &&
        j.params.prompt.toLowerCase().includes(search.toLowerCase()),
    );
  const index = viewing ? cards.findIndex(({ id }) => id === viewing) : -1;
  return (
    <main className="page gallery">
      <div className="pageHead">
        <h1>图像历史</h1>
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
        <JobHistory
          workspace={workspace}
          status={status}
          setStatus={setStatus}
          open={(jobId, resultIndex) => {
            workspace.select(jobId, resultIndex);
            openImage();
          }}
        />
      </div>
      {!cards.length && (
        <div className="emptyRow">
          {jobs.length ? '没有符合条件的作品' : '生成完成的作品会保存在这里'}
          <button onClick={() => openImage()}>去创作</button>
        </div>
      )}
      <div className="cards">
        {cards.map(({ id, j }) => (
          <button key={id} aria-haspopup="dialog" onClick={() => view(id)}>
            <StudioAsset alt="" loading="lazy" src={src(id, true)} />
            <b>{j.params.prompt}</b>
            <span>
              {j.name} · {new Date(j.created).toLocaleDateString()}
            </span>
          </button>
        ))}
      </div>
      {hasMore && (
        <button onClick={loadMore} disabled={nextPage === 'loading'}>
          {nextPage === 'failed' ? '加载失败，点击重试' : '加载更早记录'}
        </button>
      )}
      {index >= 0 && (
        <HistoryDetails
          editor={editor}
          workspace={workspace}
          cards={cards}
          index={index}
          view={view}
        />
      )}
    </main>
  );
}
