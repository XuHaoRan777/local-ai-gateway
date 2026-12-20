import React, { useEffect, useRef, useState } from 'react';
import { Check, ClipboardPaste, Eye, FileJson, SlidersHorizontal, Sparkles } from 'lucide-react';
import { connection, type Connection, type Model } from '@gateway/contracts';
import { protocolAuth } from '@gateway/contracts/presets';
import type { Protocol } from '@gateway/contracts/catalog';
import { api } from '../../api/studio';
import { KeyDestination } from './KeyDestination';
import { Modal } from '../../components/Modal';
import {
  buildImageConfig,
  editImage,
  importImageConfig,
  makeDraft,
  imagePresets,
  startImage,
  type ImageDraft,
} from './imageConfig';
import { draftGaps, ImageDraftSummary } from './ImageDraftSummary';
import { ImageHttpFields } from './ImageHttpFields';
import './imageSetup.css';

export type ImageSetup = { connection: Connection; model: Model; copy: boolean };
type Props = {
  existing?: ImageSetup;
  helpers: Model[];
  startAI?: boolean;
  hasKey?: boolean;
  models: Model[];
  first: boolean;
  close: () => void;
  saved: (generated: boolean) => Promise<void>;
};

export function ImageSetupDialog({
  existing,
  models,
  helpers,
  startAI,
  hasKey,
  first,
  close,
  saved,
}: Props) {
  const editing = !!existing && !existing.copy;
  const [draft, setDraft] = useState<ImageDraft>(() => {
    if (!existing) return { ...startImage(), primary: first };
    const value = editImage(existing.connection, existing.model);
    return existing.copy
      ? {
          ...value,
          name: value.name + ' 副本',
          alias: '',
          primary: false,
          editPrimary: false,
          enabled: false,
        }
      : value;
  });
  const [tab, setTab] = useState(startAI ? 3 : 0);
  const [assistant, setAssistant] = useState('');
  const helper = helpers.find((m) => m.alias === assistant) ?? helpers[0];
  const [key, setKey] = useState('');
  // 切换模板、换密钥或生成失败后重试，仍要遮住弹窗内保留原文中的旧密钥。
  const enteredKeys = useRef(new Set<string>());
  const pausedPoll = useRef<ImageDraft['t']['poll']>(undefined);
  function rememberKey() {
    if (key.trim()) enteredKeys.current.add(key.trim());
  }
  const [clear, setClear] = useState(false);
  const [docs, setDocs] = useState('');
  const [documentUrl, setDocumentUrl] = useState('');
  const urlInput = useRef<HTMLInputElement>(null);
  const [generated, setGenerated] = useState(false);
  const [draftNotice, setDraftNotice] = useState('');
  const [source, setSource] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState('');
  const gaps = generated ? draftGaps(draft) : [];
  const reviewing = generated && tab === 0;
  const destination =
    reviewing && key.trim() && URL.canParse(draft.url) ? new URL(draft.url).origin : '';
  useEffect(() => {
    if (preview) document.getElementById('preview')?.scrollIntoView({ block: 'center' });
  }, [preview]);
  const update = (patch: Partial<ImageDraft>) => {
    setDraft((d) => {
      const next = { ...d, ...patch };
      if (!next.t.refs.max) next.editPrimary = false;
      return next;
    });
    setPreview('');
    setMessage('');
  };
  function replaceTemplate(next: ImageDraft, keepKey = false) {
    rememberKey();
    pausedPoll.current = undefined;
    if (!keepKey) setKey('');
    setClear(false);
    setGenerated(false);
    setDraftNotice('');
    update({
      ...next,
      alias: draft.alias,
      name: draft.name || next.name,
      enabled: draft.enabled,
      primary: draft.primary,
      editPrimary: draft.editPrimary,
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
      setMessage('已载入模板，请核对模型快照和 HTTP 模板，再填写密钥。');
    } catch (e) {
      setMessage(
        e instanceof Error && !(e instanceof TypeError) ? e.message : '请检查旧配置的字段与格式',
      );
    }
  }
  async function generate(from: 'url' | 'paste') {
    const online = from === 'url';
    if (!helper || editing || busy || !(online ? documentUrl : docs).trim()) return;
    rememberKey();
    const keys = [...enteredKeys.current].filter(Boolean).sort((a, b) => b.length - a.length);
    setBusy(true);
    try {
      let text = docs;
      if (online) {
        const url = documentUrl.trim();
        let decoded: string;
        try {
          decoded = decodeURIComponent(url);
        } catch {
          throw new Error('文档地址编码无效');
        }
        if (keys.some((secret) => url.includes(secret) || decoded.includes(secret)))
          throw new Error('请先移除网址中的 API Key');
        setMessage('正在读取网页…');
        text = (await api('image-models/document', { url })).text;
        // 读取期间关闭弹窗时，不再发起可能计费的模型调用。
        if (!urlInput.current) return;
      }
      for (const secret of keys) text = text.replaceAll(secret, '{{apiKey}}');
      setMessage('正在生成配置…');
      const {
        template,
        notice,
        base = '',
        upstream,
      } = await api('assist', { alias: helper.alias, mode: '配置草稿', text });
      const modelId = upstream || (generated || existing?.copy ? '' : draft.upstream);
      const next = makeDraft('configurable-http', base + template.route, modelId, template);
      // 换站时不自动沿用旧站凭据。
      const keepKey =
        (!generated && !existing && draft.url === startImage().url) ||
        (!!base && (draft.url === base || draft.url.startsWith(base + '/')));
      replaceTemplate(next, keepKey);
      update({ enabled: false, primary: false, editPrimary: false });
      setGenerated(true);
      setTab(0);
      document.querySelector('dialog[open]')?.scrollTo(0, 0);
      setDraftNotice(
        [
          notice ??
            (!template.refs.max && /\bimage_urls\b/i.test(text)
              ? '文档提到了 image_urls，当前草稿未配置本地参考图。'
              : ''),
          key.trim() && !keepKey ? '接口站点已变化或未确定，请重新填写密钥。' : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
      setMessage('');
    } catch (e: any) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function submit(check: boolean) {
    setMessage('');
    setBusy(true);
    try {
      const endpoint = generated
        ? undefined
        : existing?.copy
          ? { ...existing.connection, id: undefined }
          : existing?.connection;
      const payload = buildImageConfig(draft, endpoint, models, !!key.trim());
      const { connection: c, model: m } = payload;
      if (
        c.auth === 'none' &&
        (key.trim() || (hasKey && !clear && existing?.connection.auth !== 'none'))
      )
        c.auth = protocolAuth(m.protocol);
      if (key.trim() && JSON.stringify(payload).includes(key.trim()))
        throw new Error('请只在密钥栏中填写 API Key');
      if (check) {
        const plans = await api('image-models/preview', payload);
        setPreview(JSON.stringify(plans, null, 2));
        return;
      }
      if (generated && (!preview || m.enabled || m.primary || m.editPrimary))
        throw new Error('草稿请保持停用，取消默认并先校验预览');
      if (!key.trim() && c.auth !== 'none' && c.enabled && !editing)
        throw new Error('请填写 API Key 或先停用配置');
      const previous = editing
        ? { connection: connection.strip().parse(existing.connection), model: existing.model }
        : undefined;
      await api(
        'image-models',
        { model: m, connection: { ...c, key, clear }, previous },
        editing ? 'PUT' : 'POST',
      );
      await saved(generated);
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
          data-input={k}
          value={draft[k]}
          placeholder={placeholder}
          disabled={editing && k === 'alias'}
          onChange={(e) => update({ [k]: e.target.value })}
        />
      </label>
    );
  }
  return (
    <Modal wide title={editing ? '编辑图像模型' : '新增图像模型'} close={close}>
      <div className="imageSetup">
        <div className="setupTabs">
          {[SlidersHorizontal, FileJson, ClipboardPaste, ...(!editing ? [Sparkles] : [])].map(
            (Icon, i) =>
              generated && (i === 1 || i === 2) ? null : (
                <button
                  key={i}
                  disabled={busy}
                  aria-pressed={i === tab}
                  onClick={() => {
                    setTab(i);
                    setMessage('');
                    document.querySelector('dialog[open]')?.scrollTo(0, 0);
                  }}
                >
                  <Icon />
                  {[generated ? '识别结果' : '基础配置', 'HTTP 模板', '粘贴配置', 'AI 配置'][i]}
                </button>
              ),
          )}
        </div>
        <fieldset disabled={busy}>
          {tab === 0 ? (
            <>
              {reviewing && <ImageDraftSummary draft={draft} gaps={gaps} notice={draftNotice} />}
              <div className="fields">
                {input('name', '配置名称', draft.upstream || '留空使用模型 ID')}
                {reviewing && input('upstream', '模型 ID', '厂商提供的模型 ID')}
                {reviewing && input('url', '请求地址', '完整 HTTPS 接口地址')}
                <label>
                  交付方式
                  <select
                    value={draft.t.poll ? 'poll' : 'sync'}
                    onChange={(e) => {
                      if (e.target.value === 'sync') {
                        pausedPoll.current = draft.t.poll;
                        update({ t: { ...draft.t, poll: undefined } });
                        return;
                      }
                      const poll = pausedPoll.current ?? {
                        method: 'GET',
                        route: reviewing ? '' : '/tasks/{{taskId}}',
                        id: reviewing ? '' : 'id',
                        status: reviewing ? '' : 'status',
                        done: reviewing ? '' : 'succeeded',
                        failed: reviewing ? '' : 'failed',
                        interval: 5000,
                        timeout: 300,
                      };
                      update({ t: { ...draft.t, poll } });
                    }}
                  >
                    <option value="sync">同步返回</option>
                    <option value="poll">异步轮询</option>
                  </select>
                </label>
                {!reviewing && input('upstream', '模型快照', '厂商提供的模型 ID')}
                <label>
                  API Key
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={key}
                    onBlur={rememberKey}
                    onChange={(e) => {
                      setKey(e.target.value);
                      setPreview('');
                      setMessage('');
                    }}
                    disabled={clear}
                    placeholder={
                      editing && existing.connection.auth === 'none'
                        ? '留空保持免认证，启用认证请填密钥'
                        : hasKey
                          ? '留空保留原密钥'
                          : '只填密钥，不加 Bearer'
                    }
                  />
                </label>
                {!reviewing && (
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
                      文生图默认
                    </label>
                    <label
                      className="check"
                      title={draft.t.refs.max ? undefined : '请先在 HTTP 模板中配置参考图'}
                    >
                      <input
                        type="checkbox"
                        disabled={!draft.t.refs.max}
                        checked={draft.editPrimary}
                        onChange={(e) => update({ editPrimary: e.target.checked })}
                      />
                      图生图默认
                    </label>
                  </div>
                )}
                {destination && (
                  <p className="full keyTarget">
                    启用后，调用时会将密钥发送到 <b>{destination}</b>
                  </p>
                )}
                {reviewing && (
                  <details className="full draftHttp">
                    <summary>HTTP 详细配置</summary>
                    <ImageHttpFields draft={draft} update={update} />
                  </details>
                )}
                <details className="full">
                  <summary>高级设置</summary>
                  <div className="fields">
                    {input('alias', '稳定别名', '留空按模型 ID 自动生成')}
                    {hasKey && (
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={clear}
                          onChange={(e) => {
                            setClear(e.target.checked);
                            setKey('');
                            setPreview('');
                          }}
                        />
                        清除已保存的密钥
                      </label>
                    )}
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
            </>
          ) : tab === 1 ? (
            <>
              <div className="fields">
                <label>
                  套用模板
                  <select
                    aria-label="套用模板"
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

                <p className="presetNotice">切换模板会替换请求和返回参数。</p>
                {input('url', '请求地址', '完整 HTTPS 接口地址')}
              </div>
              <ImageHttpFields draft={draft} update={update} />
            </>
          ) : tab === 2 ? (
            <>
              <p>
                粘贴旧版生图模型的 HTTP 配置，包括 request 和
                response。只在本机解析，请移除真实密钥，用 <code>{'{{apiKey}}'}</code> 占位。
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
          ) : helper ? (
            <>
              <div className="assistantChoice">
                <label>
                  识别模型
                  <select value={helper.alias} onChange={(e) => setAssistant(e.target.value)}>
                    {helpers.map((m) => (
                      <option key={m.alias} value={m.alias}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <p>仅发送所选来源的脱敏正文，调用文本模型可能产生费用。</p>
              </div>
              {generated && <p>重新生成会替换当前识别结果。可切回「识别结果」继续编辑。</p>}
              <label htmlFor="image-document-url">文档网址</label>
              <div className="documentSource">
                <input
                  ref={urlInput}
                  id="image-document-url"
                  type="url"
                  autoComplete="off"
                  value={documentUrl}
                  placeholder="公开的 HTTPS 文档链接"
                  onChange={(e) => {
                    setDocumentUrl(e.target.value);
                    setMessage('');
                  }}
                />
                <button
                  type="button"
                  disabled={!documentUrl.trim()}
                  onClick={() => generate('url')}
                >
                  从网址生成
                </button>
              </div>
              <p>需要登录时，可直接把网页内容粘贴到下方。请先移除个人信息。</p>
              <label>
                接口文档
                <textarea
                  aria-label="接口文档"
                  className="code"
                  value={docs}
                  onChange={(e) => {
                    setDocs(e.target.value);
                    setMessage('');
                  }}
                  placeholder="粘贴接口文档，包含请求和响应示例"
                />
              </label>
              {docs.length > 32000 && (
                <strong role="alert">正文超过 32000 字，请只保留相关段落。</strong>
              )}
            </>
          ) : (
            <p>需要先添加并启用一个文本模型，才能生成配置草稿。</p>
          )}
        </fieldset>
        {preview && tab < 2 && (
          <>
            <h3>本地校验通过 · 未发出请求</h3>
            <pre id="preview">{preview}</pre>
          </>
        )}
        <footer>
          {editing && hasKey && !key.trim() && !clear && tab < 2 && (
            <KeyDestination previous={existing.connection} url={draft.url} />
          )}
          {message && <strong role="status">{message}</strong>}
          {tab === 3 ? (
            <>
              <i />
              <button
                className="primary"
                disabled={busy || !helper || !docs.trim() || docs.length > 32000}
                onClick={() => generate('paste')}
              >
                从粘贴内容生成
              </button>
            </>
          ) : tab === 2 ? (
            <>
              <i />
              <button className="primary" disabled={!source.trim() || busy} onClick={paste}>
                载入配置
              </button>
            </>
          ) : (
            <>
              {reviewing && !message && <small>保存后默认停用，需在列表启用。</small>}
              <i />
              <button
                className={reviewing && !preview ? 'primary' : ''}
                disabled={busy || !!gaps.length}
                onClick={() => submit(true)}
              >
                <Eye />
                校验并预览
              </button>
              <button
                className={reviewing && !preview ? '' : 'primary'}
                disabled={busy || (generated && (!preview || !!gaps.length))}
                onClick={() => submit(false)}
              >
                <Check />
                {busy ? '处理中…' : generated ? '确认保存草稿' : '保存'}
              </button>
            </>
          )}
        </footer>
      </div>
    </Modal>
  );
}
