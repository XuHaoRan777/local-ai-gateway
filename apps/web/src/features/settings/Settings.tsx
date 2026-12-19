import React, { useEffect, useState } from 'react';
import { Copy, Plus, Box, KeyRound, Trash2, FlaskConical, Pencil, ImagePlus, Radio } from 'lucide-react';
import { api } from '../../api/studio';
import { Modal } from '../../components/Modal';
import { isImage, type Model } from '@gateway/contracts';
import { capabilitiesList, kindOf, labels, type Capability } from '@gateway/contracts/catalog';
import { ModelDialog, TokenDialog } from './SettingsDialog';
import { ImageSetupDialog } from './ImageSetupDialog';
import {
  enabled,
  fullUrl,
  protocolLabel,
  snapshot,
  type SavedModel,
  type TokenRow,
} from './modelConfig';
import './settings.css';

export function Settings({
  refresh,
  notify,
  tryModel,
}: {
  refresh: () => void;
  notify: (s: string) => void;
  tryModel: (m: Model) => void;
}) {
  const [filter, setFilter] = useState('');
  const [projects, setProjects] = useState(false);
  const [store, set] = useState<{ models: SavedModel[]; tokens: TokenRow[] }>({
    models: [],
    tokens: [],
  });
  const [secret, setSecret] = useState('');
  const [dialog, show] = useState<{ kind: 'image' | 'other'; row?: SavedModel; copy?: boolean }>();
  const [token, manage] = useState<TokenRow | 'new'>();
  const [busy, working] = useState(false);
  const load = () =>
    api('settings')
      .then(set)
      .catch((e) => notify(e.message));
  useEffect(() => {
    void load();
  }, []);
  const close = () => {
    show(undefined);
    manage(undefined);
  };
  async function saved(result?: { secret?: string }) {
    if (result?.secret) setSecret(result.secret);
    close();
    await load();
    refresh();
    notify('已保存');
    setFilter('');
  }
  async function remove(id: string) {
    if (
      !confirm(
        projects
          ? '撤销后无法再用该令牌访问原项目，确定撤销？'
          : '删除这个模型和它独用的密钥？已生成的作品会保留。',
      )
    )
      return;
    try {
      await api((projects ? 'tokens/' : 'models/') + encodeURIComponent(id), undefined, 'DELETE');
      await load();
      refresh();
    } catch (e: any) {
      notify(e.message);
    }
  }
  async function toggle(row: SavedModel) {
    const previous = snapshot(row);
    const next = !enabled(row);
    working(true);
    try {
      await api(
        'models',
        {
          model: { ...previous.model, enabled: next },
          connection: { ...previous.connection, enabled: next },
          previous,
        },
        'PUT',
      );
      await load();
      refresh();
      notify(next ? '已启用模型' : '已停用模型');
    } catch (e: any) {
      notify(e.message);
    } finally {
      working(false);
    }
  }
  async function check(alias: string) {
    if (!confirm('仅向模型地址发送不含密钥或正文的 HEAD 请求，检查网络连通性。继续？')) return;
    try {
      const r = await api('connect', { alias });
      notify('已收到 HEAD ' + r.status + ' · 未验证密钥或模型');
    } catch (e: any) {
      notify(e.message);
    }
  }
  async function test(m: Model) {
    if (
      !confirm(
        '将发送固定文本「一只蓝色纸船」至已保存的模型，按默认数量真实生图并保留任务。可能产生费用，继续？',
      )
    )
      return;
    try {
      await api(
        'images/generations',
        { model: m.alias, prompt: '一只蓝色纸船' },
        'POST',
        crypto.randomUUID(),
      );
      notify('已提交测试，请在图像任务中查看实际结果');
      refresh();
    } catch (e: any) {
      notify(e.message);
    }
  }

  const rows = store.models.filter((m) => !filter || kindOf(m) === filter);
  const helper = store.models
    .filter((m) => enabled(m) && kindOf(m) === 'text')
    .sort((a, b) => Number(b.primary) - Number(a.primary))[0];
  return (
    <main className="page modelSettings">
      <div className="pageHead">
        <h1>设置</h1>
        <i />
        {projects ? (
          <button className="primary" onClick={() => manage('new')}>
            <Plus />
            签发令牌
          </button>
        ) : (
          <>
            <button className="addOther" onClick={() => show({ kind: 'other' })}>
              <Plus />
              文本与语音
            </button>
            <button className="primary" onClick={() => show({ kind: 'image' })}>
              <ImagePlus />
              新增生图模型
            </button>
          </>
        )}
      </div>
      <div className="tabs">
        <button className={!projects ? 'active' : ''} onClick={() => setProjects(false)}>
          <Box />
          模型
        </button>
        <button className={projects ? 'active' : ''} onClick={() => setProjects(true)}>
          <KeyRound />
          项目接入
        </button>
      </div>
      {!projects ? (
        <>
          <div className="filters modelFilters">
            {['', ...capabilitiesList].map((k) => (
              <button key={k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>
                {labels[k as Capability] || '全部'}
              </button>
            ))}
          </div>
          {rows.length === 0 && (
            <div className="emptyRow">暂无{labels[filter as Capability] || ''}模型</div>
          )}
          <div className="modelGrid">
            {rows.map((m) => {
              const image = isImage(m),
                kind = image ? 'image' : 'other';
              const url = fullUrl(m.endpoint.base, m.template.route);
              return (
                <article key={m.alias} className="modelItem">
                  <div className="row modelKind">
                    <span>{labels[kindOf(m)]}</span>
                    {m.primary && <small>默认</small>}
                    <i />
                    <button
                      className="enableModel"
                      role="switch"
                      aria-checked={enabled(m)}
                      aria-label={'启用 ' + m.name}
                      disabled={busy}
                      onClick={() => toggle(m)}
                    >
                      {enabled(m) ? '已启用' : '已停用'}
                      <b />
                    </button>
                  </div>
                  <div className="modelInfo">
                    <h2 title={m.name}>{m.name}</h2>
                    <p title={url}>{url}</p>
                    <p title={m.alias}>
                      {m.alias} · {protocolLabel(m.protocol)}
                      {image && (m.template.poll ? ' · 轮询' : ' · 同步')}
                    </p>
                  </div>
                  <div className="row modelButtons">
                    <button
                      className="tryModel"
                      disabled={!enabled(m)}
                      onClick={() => (image ? test(m) : tryModel(m))}
                    >
                      <FlaskConical />
                      {image ? '测试生图' : '试用'}
                    </button>
                    {image && (
                      <button title="测连通" onClick={() => check(m.alias)}>
                        <Radio />
                      </button>
                    )}
                    <i />
                    <button title="复制非敏感配置" onClick={() => show({ kind, row: m, copy: true })}>
                      <Copy />
                    </button>
                    <button title="编辑" onClick={() => show({ kind, row: m })}>
                      <Pencil />
                    </button>
                    <button title="删除" onClick={() => remove(m.alias)}>
                      <Trash2 />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <p>每个令牌对应一个独立项目，仅可访问自己的任务、图片和用量。</p>
          <div className="rows">
            {!store.tokens.length && <div className="emptyRow">暂无项目令牌</div>}
            {store.tokens.map((t) => (
              <article key={t.id}>
                <div>
                  <b>{t.name}</b>
                  <p>
                    {t.scopes.map((k) => labels[k as Capability]).join(' / ')} ·{' '}
                    {new Date(t.created).toLocaleString()}
                  </p>
                </div>
                <i />
                <span>{t.enabled ? '已启用' : '已停用'}</span>
                <button onClick={() => manage(t)}>编辑</button>
                <button title="撤销" onClick={() => remove(t.id)}>
                  <Trash2 />
                </button>
              </article>
            ))}
          </div>
        </>
      )}
      {projects && (
        <>
          <h3>HTTP 和 WebSocket API</h3>
          <p>使用 Bearer 令牌。仅向项目授权所需能力。创建图像任务时提供唯一的 Idempotency-Key。</p>
          <pre>{'curl.exe ' + location.origin + '/v1/models -H "Authorization: Bearer <项目令牌>"'}</pre>
          <a href="/openapi.json" target="_blank">
            OpenAPI 文档 ↗
          </a>
          　
          <a href="/gateway.ts" download>
            统一 TypeScript SDK ↓
          </a>
          　
          <a href="/client.ps1" download>
            图像 PowerShell ↓
          </a>
          　
          <a href="/client.ts" download>
            图像 TypeScript ↓
          </a>
        </>
      )}
      {secret && (
        <Modal title="令牌仅展示一次" close={() => setSecret('')}>
          <p>请立即保存到项目后端的安全位置。</p>
          <pre>{secret}</pre>
          <button onClick={() => navigator.clipboard.writeText(secret).then(() => setSecret(''))}>
            <Copy />
            复制并关闭
          </button>
        </Modal>
      )}

      {dialog?.kind === 'image' && (
        <ImageSetupDialog
          existing={dialog.row ? { ...snapshot(dialog.row), copy: !!dialog.copy } : undefined}
          models={store.models}
          first={!store.models.some(isImage)}
          hasKey={!!dialog.row?.endpoint.mask && !dialog.copy}
          helper={helper}
          close={close}
          saved={saved}
        />
      )}
      {dialog?.kind === 'other' && (
        <ModelDialog
          row={dialog.row}
          copy={dialog.copy}
          filter={filter}
          models={store.models}
          saved={saved}
          close={close}
        />
      )}
      {token && <TokenDialog row={token === 'new' ? undefined : token} close={close} saved={saved} />}
    </main>
  );
}
