import React, { useEffect, useState } from 'react';
import {
  Copy,
  Plus,
  Plug,
  Box,
  KeyRound,
  Trash2,
  ChevronRight,
  Check,
  FlaskConical,
} from 'lucide-react';
import { api, Modal } from './ui';
import { isImage, preset, type Model } from '../../packages/contracts';
const tabs = ['连接', '模型', '项目接入'],
  paths = ['connections', 'models', 'tokens'];
const protocols = ['OpenAI', 'Gemini', 'configurable-http', 'Chat Completions', 'Anthropic Messages'];
const pretty = (v: unknown) => JSON.stringify(v, null, 2);
export function Settings({ refresh, notify }: { refresh: () => void; notify: (s: string) => void }) {
  const [tab, setTab] = useState(0),
    [store, set] = useState<any>({ connections: [], models: [], tokens: [] }),
    [draft, setDraft] = useState<any>(),
    [editing, setEditing] = useState(false),
    [raw, setRaw] = useState(''),
    [preview, setPreview] = useState(''),
    [message, setMessage] = useState(''),
    [secret, setSecret] = useState(''),
    [docs, setDocs] = useState(''),
    [busy, setBusy] = useState(false),
    [generated, setGenerated] = useState(false);
  useEffect(() => {
    if (preview) document.getElementById('preview')?.scrollIntoView({ block: 'center' });
  }, [preview]);
  const load = () =>
    api('settings')
      .then(set)
      .catch((e) => notify(e.message));
  useEffect(() => {
    void load();
  }, []);
  const conns = store.connections,
    models: Model[] = store.models,
    helper = models
      .filter(
        (x) => !isImage(x) && x.enabled && conns.some((c: any) => c.id === x.connection && c.enabled),
      )
      .sort((a, b) => Number(b.primary) - Number(a.primary))[0];
  const update = (patch: any) => {
    setDraft({ ...draft, ...patch });
    setPreview('');
    setMessage('');
  };
  function open(row?: any, copy = false) {
    const c = conns.find((x: any) => x.primary) || conns[0];
    const d = row
      ? { ...row }
      : tab === 0
        ? {
            name: '',
            base: '',
            auth: 'bearer',
            timeout: 300,
            parallel: 2,
            enabled: true,
            primary: !conns.length,
          }
        : tab === 1
          ? {
              name: '',
              alias: '',
              upstream: '',
              protocol: 'OpenAI',
              connection: c?.id || '',
              enabled: true,
              primary: !models.length,
              system:
                '按要求写作或优化图像提示词，保留原意和指定细节，只输出建议文本。自由识图时直接回答问题。',
              vision: false,
              template: preset('OpenAI'),
            }
          : { name: '' };
    delete d.mask;
    if (copy) {
      delete d.id;
      d.alias = tab === 1 ? '' : undefined;
      d.name += ' 副本';
      d.primary = false;
      d.enabled = false;
    }
    setEditing(!!row && !copy);
    setDraft(d);
    setRaw(pretty(d.template));
    setMessage('');
    setPreview('');
    setDocs('');
    setGenerated(false);
  }
  function field(k: string, label: string, placeholder = '', type = 'text', disabled = false) {
    return (
      <label>
        {label}
        <input
          type={type}
          autoComplete="off"
          value={draft[k] ?? ''}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => update({ [k]: type === 'number' ? Number(e.target.value) : e.target.value })}
        />
      </label>
    );
  }
  function check(k: string, label: string) {
    return (
      <label className="check">
        <input
          type="checkbox"
          checked={draft[k] || false}
          onChange={(e) => update({ [k]: e.target.checked })}
        />
        {label}
      </label>
    );
  }
  async function act(mode: string) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const value = { ...draft };
      if (tab === 1 && !value.alias && !editing)
        value.alias = value.upstream.replace(/[^A-Za-z0-9_.-]/g, '-');
      if (tab === 1 && !value.name) value.name = value.upstream;
      if (tab === 1 && mode === 'preview') setDraft({ ...draft, name: value.name, alias: value.alias });
      if (tab === 1) {
        try {
          value.template = JSON.parse(raw);
        } catch {
          throw new Error('请检查高级模板 JSON 语法');
        }
      }
      if (mode === 'preview') {
        setPreview(pretty(await api('preview', value)));
        return;
      }
      if (mode === 'draft') {
        const res = await api('assist', { alias: helper.alias, mode: '配置草稿', text: docs });
        update({ protocol: 'configurable-http', enabled: false, primary: false });
        setRaw(pretty(res.template));
        setGenerated(true);
        setMessage('草稿已生成，请核对路径、参数和预览，保存后再启用。');
        return;
      }
      if (generated && (!preview || value.enabled)) throw new Error('请保持停用并先校验预览');
      const result = await api(paths[tab], value, tab === 1 && editing ? 'PUT' : 'POST');
      if (result.secret) setSecret(result.secret);
      setDraft(null);
      await load();
      refresh();
      notify('已保存');
      if (tab === 0 && !editing) setTab(1);
    } catch (e: any) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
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
        '将发送固定文本「一只蓝色纸船」至已保存的模型。' +
          (isImage(m) ? '将按默认数量真实生图并保留任务。' : '将调用辅助模型。') +
          '可能产生费用，继续？',
      )
    )
      return;
    try {
      if (isImage(m)) {
        await api(
          'images/generations',
          { model: m.alias, prompt: '一只蓝色纸船' },
          'POST',
          crypto.randomUUID(),
        );
        notify('已提交测试，请在创作任务中查看实际结果');
        refresh();
      } else {
        await api('assist', { alias: m.alias, text: '一只蓝色纸船', mode: '测试' });
        notify('辅助模型调用成功');
      }
    } catch (e: any) {
      notify(e.message);
    }
  }
  const rows = store[paths[tab]];
  return (
    <main className="page">
      <div className="pageHead">
        <h1>设置</h1>
        <i />
        <button className="primary" onClick={() => open()}>
          <Plus />
          {tab === 2 ? '签发令牌' : '新建' + tabs[tab]}
        </button>
      </div>
      <div className="tabs">
        {[Plug, Box, KeyRound].map((Icon, i) => (
          <button key={i} className={tab === i ? 'active' : ''} onClick={() => setTab(i)}>
            <Icon />
            {tabs[i]}
          </button>
        ))}
      </div>
      <p>
        {
          [
            '同一连接可供多个模型使用。密钥加密保存在本机。',
            '生图和辅助模型可以独立配置。保存后可单独测试实际调用。',
            '每个令牌对应一个独立项目，仅允许访问自己的任务和图片。',
          ][tab]
        }
      </p>
      <div className="rows">
        {!rows.length && (
          <div className="emptyRow">
            {tab === 2 ? '尚未签发令牌' : '暂无' + tabs[tab]}
            <button onClick={() => (tab === 1 && !conns.length ? setTab(0) : open())}>
              {tab === 1 && !conns.length ? '先添加连接' : tab === 2 ? '签发令牌' : '新建' + tabs[tab]}
              <ChevronRight />
            </button>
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
                    x.alias + ' · ' + x.protocol + ' · ' + x.upstream,
                    new Date(x.created).toLocaleString(),
                  ][tab]
                }
              </p>
            </div>
            <i />
            <span>{x.enabled ? '已启用' : '已停用'}</span>
            {tab === 0 && (
              <button
                onClick={async () => {
                  if (!confirm('发送不含凭据和图片的 HEAD 请求到该服务地址，仅检查网络连通性。继续？'))
                    return;
                  try {
                    const r = await api('connect', { id: x.id });
                    notify('网络可达 · HTTP ' + r.status + '，尚未验证凭据和模型');
                  } catch (e: any) {
                    notify(e.message);
                  }
                }}
              >
                测连通
              </button>
            )}
            {tab === 1 && (
              <button title="实际调用测试" disabled={!x.enabled} onClick={() => test(x)}>
                <FlaskConical />
                测试
              </button>
            )}
            {tab !== 2 && (
              <button title="复制非敏感配置" onClick={() => open(x, true)}>
                <Copy />
              </button>
            )}
            <button onClick={() => open(tab === 2 ? { id: x.id, name: x.name, enabled: x.enabled } : x)}>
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
          <h3>HTTP API</h3>
          <p>使用 Bearer 令牌。每次创建任务时提供唯一的 Idempotency-Key。</p>
          <pre>{'curl.exe ' + location.origin + '/v1/models -H "Authorization: Bearer <项目令牌>"'}</pre>
          <a href="/openapi.json" target="_blank">
            OpenAPI 文档 ↗
          </a>
          　
          <a href="/client.ps1" download>
            PowerShell 完整示例 ↓
          </a>
          　
          <a href="/client.ts" download>
            TypeScript 完整示例 ↓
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
      {draft && (
        <Modal
          title={(editing ? '编辑' : tab === 2 ? '签发' : '新建') + (tab === 2 ? '项目令牌' : tabs[tab])}
          close={() => setDraft(null)}
          wide={tab === 1}
        >
          <div className="fields">
            {field('name', tab === 2 ? '项目名称' : '显示名称')}
            {tab === 0 && (
              <>
                <label>
                  认证方式
                  <select value={draft.auth} onChange={(e) => update({ auth: e.target.value })}>
                    {['bearer', 'x-goog-api-key', 'x-api-key', 'custom', 'none'].map((x, i) => (
                      <option key={x} value={x}>
                        {
                          [
                            'Bearer · OpenAI',
                            'x-goog-api-key · Gemini',
                            'x-api-key · Anthropic',
                            '自定义认证头',
                            '无需认证',
                          ][i]
                        }
                      </option>
                    ))}
                  </select>
                </label>
                <div className="full">
                  {field('base', '服务地址', 'https://api.openai.com')}
                  <p>建议填写域名。若填完整请求地址，模型路径请选择留空。更换地址需要重填密钥。</p>
                </div>
                {field('key', 'API Key', editing ? '留空保留原密钥' : '仅保存在本机', 'password')}
                {editing ? check('clear', '清除已保存的密钥') : <div />}
                {field('timeout', '超时（秒）', '1 – 600', 'number')}
                {field('parallel', '并发上限', '1 – 6', 'number')}
              </>
            )}
            {tab === 1 && (
              <>
                <label>
                  连接
                  <select
                    value={draft.connection}
                    onChange={(e) => update({ connection: e.target.value })}
                  >
                    {conns.map((c: any) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  协议预设
                  <select
                    value={draft.protocol}
                    onChange={(e) => {
                      const protocol = e.target.value;
                      update({ protocol });
                      setRaw(pretty(preset(protocol)));
                    }}
                  >
                    {protocols.map((x, i) => (
                      <option key={x} value={x}>
                        {i < 3 ? '生图' : '辅助'} · {x}
                      </option>
                    ))}
                  </select>
                </label>
                {field('upstream', '上游模型 ID', '厂商提供的模型名')}
                {field('alias', '稳定别名', '留空按模型 ID 自动命名', 'text', editing)}
                <label>
                  请求路径
                  <input
                    value={(() => {
                      try {
                        return JSON.parse(raw).route;
                      } catch {
                        return '';
                      }
                    })()}
                    placeholder="留空使用完整连接地址"
                    onChange={(e) => {
                      try {
                        setRaw(pretty({ ...JSON.parse(raw), route: e.target.value }));
                        setPreview('');
                      } catch {
                        setMessage('请检查模板语法');
                      }
                    }}
                  />
                </label>
                {!isImage(draft) && (
                  <>
                    <label className="full">
                      系统提示词
                      <textarea
                        value={draft.system}
                        onChange={(e) => update({ system: e.target.value })}
                      />
                    </label>
                    {check('vision', '开启视觉能力')}
                  </>
                )}
                {draft.protocol === 'OpenAI' && (
                  <label className="full">
                    编辑路径
                    <input
                      value={(() => {
                        try {
                          return JSON.parse(raw).editRoute ?? '';
                        } catch {
                          return '';
                        }
                      })()}
                      placeholder="留空使用完整连接地址"
                      onChange={(e) => {
                        try {
                          setRaw(pretty({ ...JSON.parse(raw), editRoute: e.target.value }));
                          setPreview('');
                        } catch {
                          setMessage('请检查模板语法');
                        }
                      }}
                    />
                  </label>
                )}
                {isImage(draft) && helper && (
                  <details className="full">
                    <summary>根据文档生成配置草稿</summary>
                    <p>提交前请清除凭据与隐私数据。将发送给 {helper.name}，可能产生费用。</p>
                    <textarea
                      value={docs}
                      onChange={(e) => setDocs(e.target.value)}
                      placeholder="粘贴接口说明、请求和响应示例"
                    />
                    <button disabled={busy || !docs} onClick={() => act('draft')}>
                      生成停用草稿
                    </button>
                  </details>
                )}
                <details className="full" open={generated || undefined}>
                  <summary>高级配置 · HTTP 模板</summary>
                  <p>
                    路径从连接地址后追加。选项第一项为默认值，null 省略。认证头仅使用 {'{{apiKey}}'}
                    。仅支持本地文件或内联参考图，无法提供公网图片链接。
                  </p>
                  <textarea
                    className="code"
                    spellCheck={false}
                    value={raw}
                    onChange={(e) => {
                      setRaw(e.target.value);
                      setPreview('');
                    }}
                  />
                </details>
              </>
            )}
            <div className="row full">
              {(tab !== 2 || editing) && check('enabled', '启用')}
              {tab !== 2 && check('primary', '设为默认')}
            </div>
          </div>
          {preview && (
            <>
              <h3>本地校验通过 · 未发出请求</h3>
              <pre id="preview">{preview}</pre>
            </>
          )}
          <footer>
            {message && <strong>{message}</strong>}
            <i />
            {tab === 1 && (
              <button disabled={busy} onClick={() => act('preview')}>
                校验并预览
              </button>
            )}
            <button className="primary" disabled={busy} onClick={() => act('save')}>
              <Check />
              {busy ? '处理中…' : generated ? '确认保存草稿' : '保存'}
            </button>
          </footer>
        </Modal>
      )}
    </main>
  );
}
