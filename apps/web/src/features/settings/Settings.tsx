import React, { useEffect, useState } from 'react';
import { Copy, Plus, Trash2, FlaskConical, Pencil, Radio } from 'lucide-react';
import { api } from '../../api/studio';
import { isImage, type Model } from '@gateway/contracts';
import { kindOf, labels, type Capability } from '@gateway/contracts/catalog';
import { ModelDialog } from './SettingsDialog';
import { ImageSetupDialog } from './ImageSetupDialog';
import { enabled, fullUrl, protocolLabel, snapshot, type SavedModel } from './modelConfig';
import './settings.css';

export function Settings({
  kind,
  refresh,
  notify,
  tryModel,
}: {
  kind: Capability;
  refresh: () => void;
  notify: (s: string) => void;
  tryModel: (m: Model) => void;
}) {
  const [models, setModels] = useState<SavedModel[]>();
  const [dialog, show] = useState<{ row?: SavedModel; copy?: boolean }>();
  const [busy, working] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    setError('');
    try {
      setModels((await api('settings')).models);
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const close = () => show(undefined);
  async function saved() {
    close();
    await load();
    refresh();
    notify('已保存');
  }
  async function remove(id: string) {
    if (!confirm('删除这个模型和它独用的密钥？已生成的作品会保留。')) return;
    try {
      await api('models/' + encodeURIComponent(id), undefined, 'DELETE');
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

  if (error)
    return (
      <main className="page" role="alert">
        {error} <button onClick={load}>重试</button>
      </main>
    );
  if (!models)
    return (
      <main className="page" role="status">
        正在加载模型…
      </main>
    );
  const rows = models.filter((m) => kindOf(m) === kind);
  const helper = models
    .filter((m) => enabled(m) && kindOf(m) === 'text')
    .sort((a, b) => Number(b.primary) - Number(a.primary))[0];
  return (
    <main className="page modelSettings">
      <div className="pageHead">
        <h1>{labels[kind]}模型</h1>
        <i />
        <button className="primary" onClick={() => show({})}>
          <Plus />
          新增{labels[kind]}模型
        </button>
      </div>
      {rows.length === 0 && <div className="emptyRow">暂无{labels[kind]}模型</div>}
      <div className="modelGrid">
        {rows.map((m) => {
          const image = isImage(m);
          const url = fullUrl(m.endpoint.base, m.template.route);
          return (
            <article key={m.alias} className="modelItem">
              <div className="row modelTitle">
                <h2 title={m.name}>{m.name}</h2>
                {m.primary && <small>默认</small>}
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
                <button title="复制非敏感配置" onClick={() => show({ row: m, copy: true })}>
                  <Copy />
                </button>
                <button title="编辑" onClick={() => show({ row: m })}>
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
      {dialog && kind === 'image' && (
        <ImageSetupDialog
          existing={dialog.row ? { ...snapshot(dialog.row), copy: !!dialog.copy } : undefined}
          models={models}
          first={!models.some(isImage)}
          hasKey={!!dialog.row?.endpoint.mask && !dialog.copy}
          helper={helper}
          close={close}
          saved={saved}
        />
      )}
      {dialog && kind !== 'image' && (
        <ModelDialog
          row={dialog.row}
          copy={dialog.copy}
          kind={kind}
          models={models}
          saved={saved}
          close={close}
        />
      )}
    </main>
  );
}
