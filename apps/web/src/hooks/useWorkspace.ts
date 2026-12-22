import { useEffect, useRef, useState } from 'react';
import { isolated } from '../api/access';
import { api } from '../api/studio';
import { pending } from '../features/images/status';
import type { Job, Cap } from '@gateway/contracts';
import type { Entry } from '@gateway/contracts/catalog';

import type { StudioVoice } from '@gateway/contracts/voices';

type Catalog = {
  voices: StudioVoice[];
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
      voices: [],
    }),
    [jobs, setJobs] = useState<Job[]>([]),
    [current, setCurrent] = useState(() => isolated() ? '' : sessionStorage.getItem('job') || ''),
    [older, setOlder] = useState<Job>(),
    [catalogOffline, setCatalogOffline] = useState(false),
    [index, choose] = useState(0),
    [offline, setOffline] = useState(false),
    [hasMore, setHasMore] = useState(false),
    [nextPage, setNextPage] = useState<'idle' | 'loading' | 'failed'>('idle');
  const pages = useRef(1);
  const revision = useRef(0);
  const selected = useRef(current);
  const job =
    jobs.find((x) => x.jobId === current) ?? (older?.jobId === current ? older : undefined);
  function select(id: string, i = 0) {
    selected.current = id;
    setCurrent(id);
    setOlder(undefined);
    choose(i);
    if (isolated()) return;
    if (id) sessionStorage.setItem('job', id);
    else sessionStorage.removeItem('job');
  }
  const catalogVersion = useRef(0);
  function refresh() {
    const version = ++catalogVersion.current;
    // 先读目标，再读展示名称。两次读取间发生替换时，旧标识会被服务端拒绝。
    api('voices')
      .then((r) => r.voices as StudioVoice[])
      .catch(() => [] as StudioVoice[])
      .then(async (voices) => {
        if (version !== catalogVersion.current) return;
        const catalog: Omit<Catalog, 'voices'> = await api('models');
        if (version !== catalogVersion.current) return;
        setConfigs({ ...catalog, voices });
        setCatalogOffline(false);
      })
      .catch(() => {
        if (version === catalogVersion.current) setCatalogOffline(true);
      });
    void reload();
  }
  async function reload() {
    const version = ++revision.current;
    const id = selected.current;
    try {
      const chunks = await Promise.all(
        Array.from({ length: pages.current }, (_, i) => fetchPage(i)),
      );
      if (version !== revision.current) return;
      const list = uniqueJobs(chunks.flat());
      const more = chunks[chunks.length - 1].length === pageSize;
      setJobs(list);
      setHasMore(more);
      // 刷新时当前任务可能在百条以外。按 ID 读取，不能插入分页或选中其他作品。
      if (id && id === selected.current && !list.some((item) => item.jobId === id)) {
        let restored: Job | undefined;
        if (more) {
          try {
            restored = await api('jobs/' + encodeURIComponent(id));
          } catch (error: any) {
            if (error.status !== 404 && error.status !== 400) throw error;
          }
        }
        if (version !== revision.current || id !== selected.current) return;
        if (
          restored?.jobId === id &&
          (restored.status !== 'succeeded' || restored.results.length)
        ) {
          setOlder(restored);
        } else {
          select('');
        }
      } else {
        setOlder(undefined);
      }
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
  const active = jobs.some((j) => pending(j.status)) || !!(job && pending(job.status));
  const disconnected = offline || catalogOffline;
  useEffect(() => {
    if (nextPage === 'loading') return;
    const t = setInterval(
      () => {
        if (disconnected) refresh();
        else void reload();
      },
      active || disconnected ? 1400 : 10000,
    );
    return () => clearInterval(t);
  }, [active, disconnected, nextPage]);
  return {
    configs,
    jobs,
    offline: disconnected,
    restoring: !!current && !job,
    active,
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
