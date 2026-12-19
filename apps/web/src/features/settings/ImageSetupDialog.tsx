import React, { useEffect, useState } from 'react';
import { Check, ClipboardPaste, Eye, FileJson, SlidersHorizontal } from 'lucide-react';
import { connection, type Connection, type Model } from '@gateway/contracts';
import type { Protocol } from '@gateway/contracts/catalog';
import { api } from '../../api/studio';
import { Modal } from '../../components/Modal';
import {
  buildImageConfig,
  editImage,
  importImageConfig,
  imagePresets,
  startImage,
  type ImageDraft,
} from './imageConfig';
import { ImageHttpFields } from './ImageHttpFields';
import './imageSetup.css';

export type ImageSetup = { connection: Connection; model: Model; copy: boolean };
type Props = {
  existing?: ImageSetup;
  editSeparately?: () => void;
  first: boolean;
  close: () => void;
  saved: () => Promise<void>;
};

export function ImageSetupDialog({ existing, editSeparately, first, close, saved }: Props) {
  const editing = !!existing && !existing.copy;
  const [draft, setDraft] = useState<ImageDraft>(() => {
    if (!existing) return { ...startImage(), primary: first };
    const value = editImage(existing.connection, existing.model);
    return existing.copy
      ? { ...value, name: value.name + ' 副本', alias: '', primary: false, enabled: false }
      : value;
  });
  const [tab, setTab] = useState(0);
  const [key, setKey] = useState('');
  const [source, setSource] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (preview) document.getElementById('preview')?.scrollIntoView({ block: 'center' });
  }, [preview]);
  const update = (patch: Partial<ImageDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setPreview('');
    setMessage('');
  };
  function replaceTemplate(next: ImageDraft) {
    setKey('');
    update({
      ...next,
      alias: draft.alias,
      name: draft.name,
      enabled: draft.enabled,
      primary: draft.primary,
      timeout: draft.timeout,
      parallel: draft.parallel,
    });
  }
  function paste() {
    try {
      const next = importImageConfig(source);
      replaceTemplate(next);
      setSource('');
      setTab(0);
      setMessage('已载入模板，请核对请求地址和上游模型 ID，再填写密钥。');
    } catch (e) {
      setMessage(
        e instanceof Error && !(e instanceof TypeError) ? e.message : '请检查旧配置的字段与格式',
      );
    }
  }
  async function submit(check: boolean) {
    setMessage('');
    setBusy(true);
    try {
      const payload = buildImageConfig(draft, editing ? existing.connection : undefined);
      const { connection: c, model: m } = payload;
      if (key.trim() && JSON.stringify(payload).includes(key.trim()))
        throw new Error('请只在密钥栏中填写 API Key');
      if (check) {
        const plans = await api('image-models/preview', payload);
        setPreview(JSON.stringify(plans, null, 2));
        return;
      }
      if (c.auth === 'none' && key.trim()) throw new Error('请在 HTTP 模板中添加含 {{apiKey}} 的认证头');
      if (!key.trim() && c.auth !== 'none' && c.enabled && !editing)
        throw new Error('请填写 API Key 或先停用配置');
      if (
        editing &&
        (c.base !== existing.connection.base ||
          m.upstream !== existing.model.upstream ||
          m.protocol !== existing.model.protocol) &&
        !confirm('变更地址、协议或模型 ID 会清除原定价，需重新配置。继续保存？')
      )
        return;
      const previous = editing
        ? { connection: connection.strip().parse(existing.connection), model: existing.model }
        : undefined;
      await api(
        'image-models',
        { model: m, connection: { ...c, key }, previous },
        editing ? 'PUT' : 'POST',
      );
      await saved();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '无法保存配置');
    } finally {
      setBusy(false);
    }
  }
  function input(k: 'name' | 'url' | 'upstream' | 'alias', label: string, placeholder: string) {
    return (
      <label className={k === 'url' ? 'full' : ''}>
        {label}
        <input
          autoComplete="off"
          spellCheck={false}
          value={draft[k]}
          placeholder={placeholder}
          disabled={editing && k === 'alias'}
          onChange={(e) => update({ [k]: e.target.value })}
        />
      </label>
    );
  }
  return (
    <Modal wide title={editing ? '编辑生图模型' : '新增生图模型'} close={close}>
      <div className="imageSetup">
        <div className="setupTabs">
          {[SlidersHorizontal, FileJson, ClipboardPaste].map((Icon, i) => (
            <button
              key={i}
              aria-pressed={i === tab}
              onClick={() => {
                setTab(i);
                setMessage('');
                setPreview('');
                document.querySelector('dialog[open]')?.scrollTo(0, 0);
              }}
            >
              <Icon />
              {['基础配置', 'HTTP 模板', '粘贴配置'][i]}
            </button>
          ))}
        </div>
        <fieldset disabled={busy}>
          {tab === 0 ? (
            <div className="fields">
              {input('name', '配置名称', '留空使用模型 ID')}
              <label>
                协议预设
                <select
                  value={draft.protocol}
                  onChange={(e) => {
                    const next = startImage(e.target.value as Protocol);
                    replaceTemplate({ ...next, upstream: draft.upstream });
                  }}
                >
                  {imagePresets.map((p, i) => (
                    <option key={p} value={p}>
                      {
                        [
                          'OpenAI Images',
                          'Google Gemini',
                          '火山 Seedream',
                          '百炼 Qwen Image',
                          '自定义 HTTP',
                        ][i]
                      }
                    </option>
                  ))}
                </select>
              </label>
              {input('url', '请求地址', 'https://api.example.com/v1/images/generations')}
              <p className="full">填写完整地址，网关不会追加生成路径。更换预设会重置地址和模板。</p>
              {input('upstream', '上游模型 ID', '厂商提供的完整模型名')}
              <label>
                API Key
                <input
                  type="password"
                  autoComplete="new-password"
                  value={key}
                  onChange={(e) => {
                    setKey(e.target.value);
                    setMessage('');
                  }}
                  placeholder={editing ? '留空保留原密钥，换站点需重填' : '只填密钥，不加 Bearer'}
                />
              </label>
              {input('alias', '稳定别名', '项目调用时使用，留空自动生成')}
              <label>
                交付方式
                <select
                  value={draft.t.poll ? 'poll' : 'sync'}
                  onChange={(e) =>
                    update({
                      t: {
                        ...draft.t,
                        poll:
                          e.target.value === 'sync'
                            ? undefined
                            : {
                                method: 'GET',
                                route: '/tasks/{{taskId}}',
                                id: 'id',
                                status: 'status',
                                done: 'succeeded',
                                failed: 'failed',
                                interval: 5000,
                                timeout: 300,
                              },
                      },
                    })
                  }
                >
                  <option value="sync">同步返回</option>
                  <option value="poll">异步轮询</option>
                </select>
              </label>
              <div className="row full">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(e) => update({ enabled: e.target.checked })}
                  />
                  启用配置
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={draft.primary}
                    onChange={(e) => update({ primary: e.target.checked })}
                  />
                  设为默认
                </label>
              </div>
              <details className="full">
                <summary>连接选项</summary>
                {editSeparately && (
                  <p>
                    {editing && '当前厂商为 ' + existing.connection.name + '。'}
                    <button
                      className="inlineSetup"
                      onClick={() => {
                        if (confirm('切换到单独配置模型会放弃此窗口未保存的改动，继续？'))
                          editSeparately();
                      }}
                    >
                      选择其他连接
                    </button>
                  </p>
                )}
                <div className="fields">
                  <label>
                    超时（秒）
                    <input
                      type="number"
                      min={1}
                      max={600}
                      value={draft.timeout}
                      onChange={(e) => update({ timeout: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    并发上限
                    <input
                      type="number"
                      min={1}
                      max={6}
                      value={draft.parallel}
                      onChange={(e) => update({ parallel: Number(e.target.value) })}
                    />
                  </label>
                </div>
              </details>
            </div>
          ) : tab === 1 ? (
            <>
              {input('url', '请求地址', '完整 HTTPS 地址')}
              <ImageHttpFields draft={draft} update={update} />
            </>
          ) : (
            <>
              <p>
                粘贴旧版生图模型的 HTTP 配置，包括 request 和 response。只在本机解析，请移除真实密钥，用{' '}
                <code>{'{{apiKey}}'}</code> 占位。
              </p>
              <label>
                旧版 HTTP 配置
                <textarea
                  spellCheck={false}
                  className="code"
                  value={source}
                  onChange={(e) => {
                    setSource(e.target.value);
                    setMessage('');
                  }}
                  placeholder='{"request": {…}, "response": {…}}'
                />
              </label>
              <p>载入会替换模板、地址和模型 ID，清空本次输入的密钥。参考图最多支持 8 张。</p>
            </>
          )}
        </fieldset>
        {preview && (
          <>
            <h3>本地校验通过 · 未发出请求</h3>
            <pre id="preview">{preview}</pre>
          </>
        )}
        <footer>
          {message && <strong role="status">{message}</strong>}
          {tab === 2 ? (
            <>
              <i />
              <button className="primary" disabled={!source.trim() || busy} onClick={paste}>
                载入配置
              </button>
            </>
          ) : (
            <>
              <button disabled={busy} onClick={() => submit(true)}>
                <Eye />
                校验并预览
              </button>
              <i />
              <button className="primary" disabled={busy} onClick={() => submit(false)}>
                <Check />
                {busy ? '处理中…' : '保存'}
              </button>
            </>
          )}
        </footer>
      </div>
    </Modal>
  );
}
