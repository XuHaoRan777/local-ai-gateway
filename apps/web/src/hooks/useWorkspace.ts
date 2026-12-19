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
    [pages, paginate] = useState(1);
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
        Array.from({ length: pages }, (_, i) => api('jobs?offset=' + 100 * i)),
      );
      const all = Array.from(new Map((chunks.flat() as Job[]).map((j) => [j.jobId, j])).values());
      if (version !== revision.current) return;
      setJobs(all);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }
  useEffect(() => {
    refresh();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [pages]);
  const active = jobs.some((j) => pending(j.status));
  useEffect(() => {
    const t = setInterval(
      () => {
        if (offline) refresh();
        else void reload();
      },
      active || offline ? 1400 : 10000,
    );
    return () => clearInterval(t);
  }, [active, pages, offline]);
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
    hasMore: jobs.length >= 100 * pages,
    loadMore: () => paginate(pages + 1),
  };
}
