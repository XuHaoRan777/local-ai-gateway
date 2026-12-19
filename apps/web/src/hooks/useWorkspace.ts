import { useEffect, useRef, useState } from 'react';
import { api } from '../api/studio';
import { pending } from '../features/images/status';
import type { Job, Cap } from '@gateway/contracts';
import type { Entry } from '@gateway/contracts/catalog';

type Catalog = {
  models: Cap[];
  helpers: { alias: string; name: string; vision: boolean; primary: boolean }[];
  catalog: Entry[];
};
const pageSize = 100;
const fetchPage = (index: number): Promise<Job[]> => api('jobs?offset=' + pageSize * index);
function uniqueJobs(jobs: Job[]) {
  return Array.from(new Map(jobs.map((job) => [job.jobId, job])).values());
}

export type Workspace = ReturnType<typeof useWorkspace>;
export function useWorkspace() {
  const [configs, setConfigs] = useState<Catalog>({
      models: [],
      helpers: [],
      catalog: [],
    }),
    [jobs, setJobs] = useState<Job[]>([]),
    [current, setCurrent] = useState(sessionStorage.getItem('job') || ''),
    [index, choose] = useState(0),
    [offline, setOffline] = useState(false),
    [hasMore, setHasMore] = useState(false),
    [nextPage, setNextPage] = useState<'idle' | 'loading' | 'failed'>('idle');
  const pages = useRef(1);
  const revision = useRef(0);
  const job = jobs.find((x) => x.jobId === current) || jobs[0];
  useEffect(() => {
    if (!current && job) select(job.jobId);
  }, [current, job]);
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
        Array.from({ length: pages.current }, (_, i) => fetchPage(i)),
      );
      if (version !== revision.current) return;
      setJobs(uniqueJobs(chunks.flat()));
      setHasMore(chunks[chunks.length - 1].length === pageSize);
      setOffline(false);
    } catch {
      if (version === revision.current) setOffline(true);
    }
  }
  // 翻到历史边界时只追加下一页。轮询仍刷新所有已加载页，按任务 ID 去重。
  async function loadMore() {
    if (!hasMore || nextPage === 'loading') return;
    setNextPage('loading');
    const version = ++revision.current;
    try {
      const chunk = await fetchPage(pages.current);
      if (version === revision.current) {
        pages.current++;
        setJobs((previous) => uniqueJobs([...previous, ...chunk]));
        setHasMore(chunk.length === pageSize);
      }
      setNextPage('idle');
    } catch {
      setNextPage('failed');
    }
  }
  useEffect(() => {
    refresh();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  const active = jobs.some((j) => pending(j.status));
  useEffect(() => {
    if (nextPage === 'loading') return;
    const t = setInterval(
      () => {
        if (offline) refresh();
        else void reload();
      },
      active || offline ? 1400 : 10000,
    );
    return () => clearInterval(t);
  }, [active, offline, nextPage]);
  return {
    configs,
    jobs,
    offline,
    job,
    index,
    choose,
    select,
    refresh,
    reload,
    hasMore,
    nextPage,
    loadMore,
  };
}
