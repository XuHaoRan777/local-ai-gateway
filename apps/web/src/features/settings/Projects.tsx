import React, { useEffect, useState } from 'react';
import { Check, Copy, Gauge, KeyRound, Pencil, Plus, RefreshCw, Route, ShieldCheck, X } from 'lucide-react';
import { ProjectDefaults, ProjectPanel } from './ProjectDefaults';
import { LimitEditor } from './ProjectLimits';
import type { Project, IssuedProject, ProjectLimitEdit, ProjectLimits } from '@gateway/contracts/projects';
import { api } from '../../api/studio';
import { Modal } from '../../components/Modal';

const risk =
  '新请求和未用票据立即失效，实时会话将断开。已受理的任务（含排队任务）仍可能外发并计费。';
export function Projects({ disable }: { disable: () => void }) {
  const [projects, list] = useState<Project[]>([]);
  const [selected, select] = useState<string>();
  const [limits, limit] = useState<string>();
  const [name, input] = useState('');
  const [editing, edit] = useState<Project>();
  const [pending, saving] = useState<string[]>([]);
  const waitingForName = !!editing && pending.includes(editing.id);
  const [busy, wait] = useState(false);
  const [error, warn] = useState('');
  const [issued, show] = useState<IssuedProject>();
  const [visible, reveal] = useState(false);
  const [copied, copy] = useState(false);
  async function run(change?: () => Promise<Project | IssuedProject>) {
    wait(true);
    warn('');
    try {
      const result = await change?.();
      if (result && 'token' in result) {
        show(result);
        copy(false);
        reveal(false);
      }
      if (result) {
        edit(undefined);
        input('');
      }
      list((await api('projects')).projects);
    } catch (e) {
      warn(e instanceof Error ? e.message : '未能确认结果，请刷新');
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void run();
  }, []);
  function update(p: Project, name: string, enabled: boolean) {
    return api('projects/' + p.id, { name, enabled, revision: p.revision }, 'PUT');
  }
  async function saveLimits(id: string, input: ProjectLimitEdit) {
    // 切换项目或关闭弹窗后仍跟踪保存，避免同一项目两次写入的回执颠倒。
    saving((ids) => [...ids, id]);
    try {
      const result: ProjectLimits = await api('projects/' + id + '/limits', input, 'PUT');
      // 只衔接本次保存的版本，不能让旧草稿覆盖其他管理员的修改。
      const advance = (p: Project) =>
        p.id === id && p.revision === input.revision ? { ...p, revision: result.revision } : p;
      edit((current) => current && advance(current));
      list((current) => current.map(advance));
      return result;
    } finally {
      saving((ids) => ids.filter((item) => item !== id));
    }
  }
  return (
    <div className="projectSettings">
      <div className="row">
        <ShieldCheck className="ink" />
        <b>已启用隔离</b>
        <p>每个项目只使用自己的令牌和资源。名称可以相同，归属以项目 ID 为准。</p>
        <i />
        <button
          disabled={busy}
          onClick={() => {
            edit(undefined);
            input('');
            void run();
          }}
        >
          <RefreshCw />
          刷新
        </button>
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && !waitingForName && name.trim())
            void run(() =>
              editing ? update(editing, name, editing.enabled) : api('projects', { name }),
            );
        }}
      >
        <input
          aria-label="项目名称"
          value={name}
          disabled={busy}
          maxLength={80}
          onChange={(e) => input(e.target.value)}
          placeholder="输入项目名称"
        />
        <button className="primary" disabled={busy || waitingForName || !name.trim()}>
          {editing ? (
            <>
              <Check />
              保存名称
            </>
          ) : (
            <>
              <Plus />
              创建项目
            </>
          )}
        </button>
        {editing && (
          <button
            type="button"
            onClick={() => {
              edit(undefined);
              input('');
            }}
          >
            <X />
            取消
          </button>
        )}
      </form>
      {error && <strong role="alert">{error}</strong>}
      {!projects.length && !busy && !error && <p>还没有项目。创建后可签发一枚专用令牌。</p>}
      {projects.map((p) => (
        <div className="projectRow" key={p.id}>
          <div>
            <b>{p.name}</b>
            <code>{p.id}</code>
          </div>
          <span className={p.enabled ? 'ink' : ''}>{p.enabled ? '已启用' : '已停用'}</span>
          <span>{p.hasToken ? (p.enabled ? '令牌有效' : '令牌暂停') : '无令牌'}</span>
          <button disabled={busy} onClick={() => select(p.id)}>
            <Route />用途默认项
          </button>
          <button disabled={busy || pending.includes(p.id)} onClick={() => limit(p.id)}>
            <Gauge />{pending.includes(p.id) ? '正在保存' : '限额'}
          </button>
          <button
            title="改名"
            disabled={busy}
            onClick={() => {
              edit(p);
              input(p.name);
            }}
          >
            <Pencil />
            改名
          </button>
          <button
            disabled={busy}
            onClick={() => {
              if (
                confirm(p.enabled ? '停用此项目？' + risk : '恢复此项目？未撤销的令牌将重新生效。')
              )
                void run(() => update(p, p.name, !p.enabled));
            }}
          >
            {p.enabled ? '停用' : '恢复'}
          </button>
          <button
            disabled={busy || (!p.enabled && !p.hasToken)}
            onClick={() => {
              if (p.hasToken && !confirm('撤销令牌后无法恢复。' + risk)) return;
              void run(() =>
                api(
                  'projects/' + p.id + '/token',
                  { revision: p.revision },
                  p.hasToken ? 'DELETE' : 'POST',
                ),
              );
            }}
          >
            <KeyRound />
            {p.hasToken ? '撤销令牌' : '签发令牌'}
          </button>
        </div>
      ))}
      <footer>
        <p>停用或撤销令牌无法阻止已受理任务继续外发和计费。</p>
        <i />
        <button disabled={busy} onClick={disable}>
          恢复共享直连
        </button>
      </footer>
      {selected && (
        <Modal wide title="项目用途默认项" close={() => select(undefined)}>
          <ProjectPanel projects={projects} id={selected} select={select}>
            {(id) => <ProjectDefaults id={id} />}
          </ProjectPanel>
        </Modal>
      )}
      {limits && (
        <Modal wide title="项目调用限额" close={() => {
          limit(undefined);
          void run();
        }}>
          <ProjectPanel projects={projects} id={limits} select={limit} pending={pending}>
            {(id) => <LimitEditor id={id} saving={pending.includes(id)} onSave={saveLimits} />}
          </ProjectPanel>
        </Modal>
      )}
      {issued && (
        <Modal title="保存项目令牌" close={() => show(undefined)}>
          <div className="pairForm">
            <b>{issued.name}</b>
            <code>{issued.id}</code>
            <p>仅本次显示。请存入调用方的凭据管理器，丢失需撤销后重新签发。</p>
            <input
              readOnly
              type={visible ? 'text' : 'password'}
              aria-label="新令牌"
              autoComplete="off"
              value={issued.token}
              onFocus={(e) => e.target.select()}
            />
            <div className="row">
              <button onClick={() => reveal(!visible)}>{visible ? '隐藏令牌' : '显示令牌'}</button>
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(issued.token);
                    copy(true);
                  } catch {
                    reveal(true);
                  }
                }}
              >
                <Copy />
                {copied ? '已复制' : '复制令牌'}
              </button>
              <i />
              <button className="primary" onClick={() => show(undefined)}>
                已保存
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
