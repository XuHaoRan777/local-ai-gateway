import React, { useEffect, useState } from 'react';
import { Aperture, ArrowRight, Copy, LockKeyhole, ShieldCheck } from 'lucide-react';
import type { AccessAction } from '@gateway/contracts/projects';
import { isolated, pair, resetStudio, state } from '../../api/access';
import { Modal } from '../../components/Modal';
import { App } from '../../App';
import { Projects } from './Projects';
import './access.css';

const labels = {
  unlock: '解锁工作台',
  enable: '启用项目隔离',
  disable: '恢复共享直连',
};
const descriptions = {
  unlock:
    '在本机终端运行命令，用一次性码解锁。会话仅在当前页面有效，最长 8 小时，刷新或重启后需重新取码。',
  enable:
    '启用后所有 /v1 请求和实时握手都要项目令牌。请先改好旧脚本。原 local 数据保留在共享空间，项目无法读取。工作台也需单独解锁。',
  disable:
    '所有项目将停用，实时连接会断开。原 local 数据重新可见，同机程序无需令牌也能调用模型并产生费用。仅在信任本机程序时恢复共享。',
};
export function PairForm({ action, done }: { action: AccessAction; done: () => void }) {
  const [error, warn] = useState('');
  const [code, input] = useState('');
  const [busy, wait] = useState(false);
  const [copied, copy] = useState(false);
  const command = 'docker exec codexu-ai-gateway node dist/studio-access.mjs ' + action;
  return (
    <form
      className="pairForm"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !code.trim()) return;
        input('');
        wait(true);
        warn('');
        try {
          await pair(action, code.trim());
          done();
        } catch (err) {
          warn(err instanceof Error ? err.message : '请重新取码');
          wait(false);
        }
      }}
    >
      <p>{descriptions[action]}</p>
      <div className="accessCommand">
        <code>{command}</code>
        <button
          type="button"
          title="复制取码命令"
          onClick={() =>
            navigator.clipboard.writeText(command).then(
              () => copy(true),
              () => warn('请手动复制命令'),
            )
          }
        >
          <Copy />
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <label>
        一次性码 <small>5 分钟有效 · 仅限本次操作</small>
        <input
          type="password"
          autoComplete="off"
          placeholder="粘贴终端显示的一次性码"
          value={code}
          onChange={(e) => input(e.target.value)}
        />
      </label>
      {error && <strong role="alert">{error}</strong>}
      <button type="submit" className="primary" disabled={busy || !code.trim()}>
        {labels[action]} <ArrowRight />
      </button>
    </form>
  );
}

export function ProjectSettings() {
  const [open, show] = useState(false);
  const [disable, request] = useState(false);
  const title = isolated() ? '项目管理' : '项目隔离';
  return (
    <>
      <button onClick={() => show(true)}>
        <ShieldCheck />
        {title}
      </button>
      {open && (
        <Modal
          wide={isolated()}
          title={title}
          close={() => {
            request(false);
            show(false);
          }}
        >
          {isolated() ? (
            <Projects disable={() => request(true)} />
          ) : (
            <PairForm
              action="enable"
              done={() => window.dispatchEvent(new Event('studio-unlocked'))}
            />
          )}
          {disable && (
            <Modal title={labels.disable} close={() => request(false)}>
              <PairForm action="disable" done={resetStudio} />
            </Modal>
          )}
        </Modal>
      )}
    </>
  );
}

export function AccessGate() {
  const [screen, show] = useState<'loading' | 'error' | 'locked' | 'shared' | 'open'>('loading');
  useEffect(() => {
    let active = true;
    const initial = async () => {
      try {
        const { isolated: locked } = await state();
        if (active) show(locked ? 'locked' : 'shared');
      } catch {
        if (active) show('error');
      }
    };
    const unlocked = () => show('open');
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) resetStudio();
    };
    window.addEventListener('studio-unlocked', unlocked);
    window.addEventListener('pageshow', restore);
    void initial();
    return () => {
      active = false;
      window.removeEventListener('studio-unlocked', unlocked);
      window.removeEventListener('pageshow', restore);
    };
  }, []);
  useEffect(() => {
    if (screen !== 'open' && screen !== 'shared') return;
    const check = async () => {
      try {
        if ((await state()).isolated !== isolated()) resetStudio();
      } catch {
        /* 失联由工作台提示，重连时重新核对。 */
      }
    };
    const id = window.setInterval(check, 3000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', check);
    };
  }, [screen]);
  if (screen === 'open' || screen === 'shared') return <App key={screen} />;
  return (
    <main className="studioLock">
      <section>
        <div className="lockBrand">
          <Aperture /> 取景 <i />
          <LockKeyhole /> 项目隔离
        </div>
        {screen === 'locked' ? (
          <>
            <h1>解锁工作台</h1>
            <PairForm action="unlock" done={() => show('open')} />
          </>
        ) : screen === 'error' ? (
          <>
            <p role="alert">无法确认访问模式。请检查本机网关是否在线。</p>
            <button onClick={resetStudio}>重新连接</button>
          </>
        ) : (
          <p role="status">正在确认访问模式…</p>
        )}
      </section>
    </main>
  );
}
