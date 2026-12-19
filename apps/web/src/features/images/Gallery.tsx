import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { src } from '../../api/studio';
import { ImageDetails } from './ImageDetails';
import type { Workspace } from '../../hooks/useWorkspace';
export function Gallery({
  active,
  workspace,
  openImage,
}: {
  active: boolean;
  workspace: Workspace;
  openImage: () => void;
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [viewing, view] = useState('');
  if (!active) return null;
  const { jobs, hasMore, loadMore } = workspace;
  const cards = jobs
    .flatMap((j) => j.results.map((id, i) => ({ id, j, i })))
    .filter(
      ({ j }) =>
        (!filter || filter === j.params.model) &&
        j.params.prompt.toLowerCase().includes(search.toLowerCase()),
    );
  const selected = viewing && cards.find(({ id }) => id === viewing);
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
            <img alt="" loading="lazy" src={src(id, true)} />
            <b>{j.params.prompt}</b>
            <span>
              {j.name} · {new Date(j.created).toLocaleDateString()}
            </span>
          </button>
        ))}
      </div>
      {hasMore && <button onClick={loadMore}>加载更早记录</button>}
      {selected && (
        <ImageDetails
          job={selected.j}
          index={selected.i}
          choose={(n) => view(selected.j.results[n])}
          close={() => view('')}
        />
      )}
    </main>
  );
}
