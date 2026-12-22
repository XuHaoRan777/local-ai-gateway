import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { Project, ProjectLimitEdit, ProjectLimits } from '@gateway/contracts/projects';
import { api } from '../../api/studio';

function value(n: number | null) {
  return n == null ? '' : String(n);
}

export function LimitEditor({
  id,
  onSaved,
}: {
  id: string;
  onSaved: (id: string, previous: string, revision: string) => void;
}) {
  const path = 'projects/' + id + '/limits';
  const [limits, display] = useState<ProjectLimits>();
  const [enabled, enable] = useState(false);
  const [monthly, setMonthly] = useState('');
  const [concurrent, setConcurrent] = useState('');
  const [error, warn] = useState('');
  const [saving, wait] = useState(false);
  const [saved, confirm] = useState(false);
  function load(data: ProjectLimits) {
    display(data);
    setMonthly(value(data.monthlyCalls));
    setConcurrent(value(data.concurrentCalls));
  }
  useEffect(() => {
    Promise.all([api(path), api('projects')])
      .then(([data, current]) => {
        const project = current.projects.find((p: Project) => p.id === id);
        if (data.revision !== project?.revision) throw new Error('项目已更新，请刷新后重试');
        enable(project.enabled);
        load(data);
      })
      .catch((e) => warn(e.message));
  }, [id, path]);
  if (!limits) return <p role="status">{error || '正在读取限额…'}</p>;
  const disabled = !enabled || saving || !!error;
  const changed =
    monthly !== value(limits.monthlyCalls) || concurrent !== value(limits.concurrentCalls);
  async function save(revision: string) {
    const input: ProjectLimitEdit = {
      revision,
      monthlyCalls: monthly === '' ? null : Number(monthly),
      concurrentCalls: concurrent === '' ? null : Number(concurrent),
    };
    wait(true);
    try {
      const result: ProjectLimits = await api(path, input, 'PUT');
      load(result);
      onSaved(id, revision, result.revision);
      confirm(true);
    } catch (e) {
      warn((e instanceof Error ? e.message : '未确认保存结果') + '，请刷新核对。');
    } finally {
      wait(false);
    }
  }
  return (
    <form
      className="projectLimits"
      onChange={() => confirm(false)}
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && !disabled) void save(limits.revision);
      }}
    >
      <p>
        {limits.month} ·
        北京时间自然月。所有模型共用限额，受理即计一次，失败或取消不退次数。排队也占并发，跨月在途仍占用，直到网关结束处理。
      </p>
      {(
        [
          ['每月受理上限', '本月已受理', limits.used, limits.monthlyCalls, monthly, setMonthly],
          [
            '并发上限',
            '当前在途',
            limits.active,
            limits.concurrentCalls,
            concurrent,
            setConcurrent,
          ],
        ] as const
      ).map(([label, metric, count, max, draft, update]) => (
        <div className="limitLine" key={label}>
          <div>
            <span>{metric}</span>
            <strong>
              {count.toLocaleString()} / {max?.toLocaleString() ?? '不限'}
            </strong>
            {max !== null && count >= max && <span className="purposeBlocked">已达上限</span>}
          </div>
          <label>
            {label}
            <input
              type="number"
              min="0"
              max="2147483647"
              step="1"
              placeholder="不限"
              disabled={disabled}
              value={draft}
              onChange={(e) => update(e.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={disabled || !draft}
            aria-label={label + '设为不限'}
            onClick={() => {
              update('');
              confirm(false);
            }}
          >
            不限
          </button>
        </div>
      ))}
      <p>留空为不限，填 0 暂停新受理。保存后仅影响新请求，已有任务继续执行。</p>
      <footer>
        <span role="status" className={error ? 'purposeBlocked' : 'ink'}>
          {error || (!enabled ? '项目已停用，限额只读' : saved ? '限额已保存' : '')}
        </span>
        <i />
        <button className="primary" disabled={disabled || !changed}>
          <Check />
          {saving ? '正在保存…' : '保存限额'}
        </button>
      </footer>
    </form>
  );
}
