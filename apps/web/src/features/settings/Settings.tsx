import { Editor, type Edit } from '../billing/Editor';
import type { Report } from '@gateway/contracts/billing';
import React, { useEffect, useState } from 'react';
import { Copy, Plus, Plug, Box, KeyRound, Trash2, ChevronRight, FlaskConical } from 'lucide-react';
import { api } from '../../api/studio';
import { Modal } from '../../components/Modal';
import { isImage } from '@gateway/contracts/presets';
import type { Connection, Model } from '@gateway/contracts';
import { capabilitiesList, kindOf, labels, type Capability } from '@gateway/contracts/catalog';
import { SettingsDialog } from './SettingsDialog';
import { ImageSetupDialog, type ImageSetup } from './ImageSetupDialog';
import { tabs, paths, protocolLabel, type DialogOptions } from './useSettingsForm';

export function Settings({
  refresh,
  notify,
  tryModel,
}: {
  refresh: () => void;
  notify: (s: string) => void;
  tryModel: (m: Model) => void;
}) {
  const [fee, editFee] = useState<Edit>();
  async function configureFee(alias?: string, owner?: string) {
    try {
      const report: Report = await api('billing');
      const price = report.prices.find((p) => p.alias === alias);
      const budget = report.budgets.find((b) => b.owner === owner);
      if (price) editFee({ price });
      else if (budget) editFee({ budget });
      else notify('配置已变更，请刷新页面');
    } catch (e: any) {
      notify(e.message);
    }
  }
  const [filter, setFilter] = useState('');
  const [preferred, prefer] = useState('');
  const [tab, setTab] = useState(1),
    [store, set] = useState<any>({ connections: [], models: [], tokens: [] }),
    [secret, setSecret] = useState('');
  const [dialog, show] = useState<DialogOptions>();
  const [imageSetup, setImageSetup] = useState<ImageSetup | 'new'>();
  const open = (row?: Record<string, any>, copy = false) => {
    if (tab === 1 && row) {
      const model = row as Model;
      const connection: Connection | undefined = conns.find(
        (c: Connection) => c.id === model.connection,
      );
      if (
        isImage(model) &&
        connection &&
        connection.enabled === model.enabled &&
        new URL(connection.base).origin === connection.base &&
        store.models.filter((m: Model) => m.connection === model.connection).length === 1
      ) {
        setImageSetup({ model, connection, copy });
        return;
      }
    }
    show({ row, copy });
  };
  const load = () =>
    api('settings')
      .then(set)
      .catch((e) => notify(e.message));
  useEffect(() => {
    void load();
  }, []);
  const conns = store.connections;
  async function saved(result: { secret?: string; id: string }) {
    if (result.secret) setSecret(result.secret);
    const createdConnection = tab === 0 && (!dialog?.row || dialog.copy);
    show(undefined);
    await load();
    refresh();
    notify('已保存');
    if (createdConnection) {
      prefer(result.id);
      setTab(1);
    }
    setFilter('');
  }
  async function remove(id: string) {
    if (!confirm(tab === 2 ? '撤销后无法再用该令牌访问原项目，确定撤销？' : '确认删除此项？')) return;
    try {
      await api(paths[tab] + '/' + id, undefined, 'DELETE');
      await load();
      refresh();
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
  const rows = store[paths[tab]].filter((x: Model) => tab !== 1 || !filter || kindOf(x) === filter);
  return (
    <main className="page">
      <div className="pageHead">
        <h1>设置</h1>
        <i />
        {(tab !== 1 || conns.length > 0) && (
          <button className={tab !== 1 ? 'primary' : ''} onClick={() => open()}>
            <Plus />
            {tab === 2 ? '签发令牌' : '新建' + tabs[tab]}
          </button>
        )}
        {tab === 1 && (
          <button className="primary" onClick={() => setImageSetup('new')}>
            <Plus />
            新增生图模型
          </button>
        )}
      </div>
      <div className="tabs">
        {[1, 0, 2].map((i) => {
          const Icon = [Plug, Box, KeyRound][i];
          return (
            <button key={i} className={tab === i ? 'active' : ''} onClick={() => setTab(i)}>
              <Icon />
              {tabs[i]}
            </button>
          );
        })}
      </div>
      <p>
        {
          [
            '同一连接可供多个模型使用。密钥加密保存在本机。',
            <>
              生图可直接填写完整地址和密钥，或粘贴旧配置。文本、语音和共享密钥请先
              <button
                className="inlineSetup"
                onClick={() => {
                  setTab(0);
                  show({ copy: false });
                }}
              >
                新建连接
              </button>
              。
            </>,
            '每个令牌对应一个独立项目，仅可访问自己的任务、图片和用量。签发后可单独设置月预算。',
          ][tab]
        }
      </p>
      {tab === 1 && (
        <div className="filters">
          {['', ...capabilitiesList].map((k) => (
            <button key={k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>
              {labels[k as Capability] || '全部'}
            </button>
          ))}
        </div>
      )}
      <div className="rows">
        {!rows.length && (
          <div className="emptyRow">
            {tab === 2 ? '尚未签发令牌' : '暂无' + tabs[tab]}
            {tab === 1 && (!filter || filter === 'image') ? (
              <button onClick={() => setImageSetup('new')}>
                配置生图接口 <ChevronRight />
              </button>
            ) : (
              <button onClick={() => (tab === 1 && !conns.length ? setTab(0) : open())}>
                {tab === 1 && !conns.length ? '先添加连接' : tab === 2 ? '签发令牌' : '新建' + tabs[tab]}
                <ChevronRight />
              </button>
            )}
          </div>
        )}
        {rows.map((x: any) => (
          <article key={x.id || x.alias}>
            <div>
              <b>{x.name}</b>
              {x.primary && <small>默认</small>}
              <p>
                {
                  [
                    x.base + ' ' + x.mask,
                    tab === 1 &&
                      labels[kindOf(x)] +
                        ' · ' +
                        x.alias +
                        ' · ' +
                        protocolLabel(x.protocol) +
                        ' · ' +
                        x.upstream,
                    tab === 2 &&
                      x.scopes.map((k: Capability) => labels[k]).join(' / ') +
                        ' · ' +
                        new Date(x.created).toLocaleString(),
                  ][tab]
                }
              </p>
            </div>
            <i />
            <span>{x.enabled ? '已启用' : '已停用'}</span>
            {(tab === 0 || (tab === 1 && isImage(x))) && (
              <button
                onClick={async () => {
                  if (
                    !confirm(
                      '发送不含密钥、提示词和图片的 HEAD 请求。仅检查网络连通性，不提交生图。继续？',
                    )
                  )
                    return;
                  try {
                    const r = await api(
                      'connect',
                      tab === 0 ? { id: x.id } : { id: x.connection, alias: x.alias },
                    );
                    notify('已收到 HEAD ' + r.status + ' · 未带密钥，不能判断实际调用是否可用');
                  } catch (e: any) {
                    notify(e.message);
                  }
                }}
              >
                测连通
              </button>
            )}
            {tab === 1 && (
              <button
                title={isImage(x) ? '实际调用测试' : '打开工作台'}
                disabled={!x.enabled || !conns.some((c: any) => c.id === x.connection && c.enabled)}
                onClick={() => (isImage(x) ? test(x) : tryModel(x))}
              >
                <FlaskConical />
                {isImage(x) ? '测试生图' : '试用'}
              </button>
            )}
            {tab !== 0 && (
              <button onClick={() => configureFee(x.alias, x.id)}>{tab === 1 ? '价格' : '预算'}</button>
            )}
            {tab !== 2 && (
              <button title="复制非敏感配置" onClick={() => open(x, true)}>
                <Copy />
              </button>
            )}
            <button
              onClick={() =>
                open(tab === 2 ? { id: x.id, name: x.name, enabled: x.enabled, scopes: x.scopes } : x)
              }
            >
              编辑
            </button>
            <button title={tab === 2 ? '撤销' : '删除'} onClick={() => remove(x.id || x.alias)}>
              <Trash2 />
            </button>
          </article>
        ))}
      </div>
      {tab === 2 && (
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
      {fee && (
        <Editor
          edit={fee}
          close={() => editFee(undefined)}
          saved={() => {
            editFee(undefined);
            notify('已保存');
          }}
        />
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
      {imageSetup && (
        <ImageSetupDialog
          existing={imageSetup === 'new' ? undefined : imageSetup}
          editSeparately={
            imageSetup === 'new'
              ? undefined
              : () => {
                  setImageSetup(undefined);
                  show({ row: imageSetup.model, copy: imageSetup.copy });
                }
          }
          first={!store.models.some(isImage)}
          close={() => setImageSetup(undefined)}
          saved={async () => {
            setImageSetup(undefined);
            await load();
            setTab(1);
            setFilter('image');
            refresh();
            notify('已保存生图模型');
          }}
        />
      )}
      {dialog && (
        <SettingsDialog
          tab={tab}
          conns={conns}
          models={store.models}
          options={dialog}
          preferred={preferred}
          filter={filter}
          saved={saved}
          close={() => show(undefined)}
        />
      )}
    </main>
  );
}
