import React, { useEffect, useState } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import type { Project } from '@gateway/contracts/projects';
import type { ProjectPurpose, ProjectPurposeEdit } from '@gateway/contracts/purposes';
import { api } from '../../api/studio';
import { condition, purposeNames, reasonNames } from './PurposeDefaults';
import './purpose-defaults.css';

export function ProjectPanel({
  projects,
  id,
  select,
  pending = [],
  children,
}: {
  projects: Project[];
  id: string;
  select: (id: string) => void;
  pending?: string[];
  children: (id: string) => React.ReactNode;
}) {
  const [refresh, reload] = useState(0);
  return (
    <div className="projectDefaults">
      <div className="row">
        <label htmlFor="purposeProject">当前项目</label>
        <select id="purposeProject" value={id} onChange={(e) => select(e.target.value)}>
          {projects.map((p) => (
            <option key={p.id} value={p.id} disabled={pending.includes(p.id)}>
              {p.name} · {p.id}{pending.includes(p.id) ? ' · 正在保存' : ''}
            </option>
          ))}
        </select>
        <button disabled={pending.includes(id)} onClick={() => reload((n) => n + 1)}>
          <RefreshCw />
          刷新
        </button>
      </div>
      <React.Fragment key={id + refresh}>{children(id)}</React.Fragment>
    </div>
  );
}

function sourceOf(row: ProjectPurpose) {
  if (row.projectMode !== 'inherit') return row.projectMode === 'off' ? '项目停用此项' : '项目指定';
  if (row.source === 'inherited') return '全局跟随' + purposeNames[row.base];
  return row.source === 'assigned'
    ? '全局指定'
    : row.source === 'off'
      ? '全局已停用'
      : '全局基础默认';
}

// 切换时卸载整个编辑器，异步读写只能更新原项目的局部状态。
export function ProjectDefaults({ id }: { id: string }) {
  const path = 'projects/' + id + '/purpose-defaults';
  const [rows, list] = useState<ProjectPurpose[]>([]);
  const [enabled, enable] = useState(false);
  const [draft, edit] = useState<{ row: ProjectPurpose; value: string }>();
  const [saving, wait] = useState(false);
  const [error, warn] = useState('');
  const [notice, report] = useState('');
  useEffect(() => {
    Promise.all([api(path), api('projects')])
      .then(([data, current]) => {
        enable(!!current.projects.find((p: Project) => p.id === id)?.enabled);
        list(data.purposes);
      })
      .catch((e) => warn(e.message));
  }, [id, path]);

  async function save(row: ProjectPurpose, value: string) {
    const input: ProjectPurposeEdit = {
      purpose: row.purpose,
      revision: row.revision,
      ...(value === 'inherit' || value === 'off'
        ? { mode: value }
        : { mode: 'assign', alias: value.slice(7) }),
    };
    wait(true);
    try {
      const updated: ProjectPurpose = await api(path, input, 'PUT');
      list(rows.map((item) => (item === row ? updated : item)));
      report(purposeNames[row.purpose] + '已保存');
    } catch (e) {
      warn(e instanceof Error ? e.message + '，请刷新后核对。' : '保存结果未确认，请刷新核对。');
    } finally {
      edit(undefined);
      wait(false);
    }
  }
  const count = rows.filter((r) => r.status === 'callable').length;
  return (
    <>
      <p>
        每项独立生效。继承取全局同一用途的结果。停用普通文本后，图文、JSON、流和工具仍可能可用。
      </p>
      <div className="row purposeSummary" role="status">
        {error ? (
          <strong className="purposeBlocked">{error}</strong>
        ) : !rows.length ? (
          '正在读取用途…'
        ) : !enabled ? (
          '项目已停用，设置只读。下方显示恢复后各用途的状态。'
        ) : (
          <>
            <strong>
              {count} / {rows.length} 项可调用
            </strong>
            <span>{notice}</span>
          </>
        )}
      </div>
      <div className="purposeDefaults projectLines">
        {rows.map((row) => {
          const { purpose, configuredAlias, candidates } = row;
          const current =
            row.projectMode === 'assign' ? 'assign:' + configuredAlias : row.projectMode;
          const value = draft?.row === row ? draft.value : current;
          const disabled = !enabled || saving || !!error;
          return (
            <div className="purposeLine" key={purpose}>
              <div>
                <strong>{purposeNames[purpose]}</strong>
                <span>{condition[purpose]}</span>
              </div>
              <div>
                <span className={row.status === 'callable' ? 'purposeReady' : 'purposeBlocked'}>
                  {reasonNames[row.reason]}
                  {(row.alias ?? configuredAlias) && ' · ' + (row.alias ?? configuredAlias)}
                </span>
                <span>{sourceOf(row)}</span>
              </div>
              <select
                aria-label={purposeNames[purpose] + '项目选择'}
                disabled={disabled}
                value={value}
                onChange={(e) => {
                  edit({ row, value: e.target.value });
                  report('');
                }}
              >
                <option value="inherit">继承全局</option>
                {configuredAlias && !candidates.includes(configuredAlias) && (
                  <option value={current} disabled>
                    指定 · {configuredAlias}
                  </option>
                )}
                {candidates.map((alias) => (
                  <option key={alias} value={'assign:' + alias}>
                    指定 · {alias}
                  </option>
                ))}
                <option value="off">单独停用</option>
              </select>
              <button
                disabled={disabled || current === value}
                onClick={() => save(row, value)}
                aria-label={'保存项目' + purposeNames[purpose]}
              >
                <Check />
                保存
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
