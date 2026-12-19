import { Editor, type Edit } from './billing/Editors';
import type { Report } from '../../packages/contracts/billing';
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
import { isImage, preset } from '../../packages/contracts/presets';
import type { Model } from '../../packages/contracts';
const tabs = ['连接', '模型', '项目接入'],
  paths = ['connections', 'models', 'tokens'];
import {
  capabilitiesList,
  kindOf,
  labels,
  specs,
  protocols,
  providers,
  vendors,
  voiceList,
  type Vendor,
  type Protocol,
  type Capability,
} from '../../packages/contracts/catalog';
const writing =
  '按要求写作或优化图像提示词，保留原意和指定细节，只输出建议文本。自由识图时直接回答问题。';
const protocolLabel = (p: Protocol) =>
  p === 'Gemini' ? 'Gemini · Nano Banana' : p === 'Seedream' ? '豆包 Seedream' : p;
function defaults(protocol: Protocol, vendor: Vendor) {
  const kind = specs[protocol].kind;
  return {
    protocol,
    system: kind === 'text' ? writing : '',
    vision: false,
    template: preset(protocol, vendor),
    voices: specs[protocol].voices,
  };
}
const pretty = (v: unknown) => JSON.stringify(v, null, 2);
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
  const [headerText, setHeaderText] = useState('{}');
  const [voices, setVoices] = useState(''),
    [filter, setFilter] = useState(''),
    [preferred, prefer] = useState('');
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
        (x) =>
          kindOf(x) === 'text' &&
          x.enabled &&
          conns.some((c: any) => c.id === x.connection && c.enabled),
      )
      .sort((a, b) => Number(b.primary) - Number(a.primary))[0];
  const update = (patch: any) => {
    setDraft({ ...draft, ...patch });
    setPreview('');
    setMessage('');
  };
  function open(row?: any, copy = false) {
    const c =
      conns.find((x: any) => x.id === preferred) || conns.find((x: any) => x.primary) || conns[0];
    const vendor: Vendor = c?.vendor ?? '自定义';
    const initial =
      providers[vendor].protocols.find((p) => specs[p].kind === filter) ??
      providers[vendor].protocols[0];
    const d = row
      ? { ...row }
      : tab === 0
        ? {
            name: '',
            vendor: '自定义',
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
              ...defaults(initial, vendor),
              connection: c?.id || '',
              enabled: true,
              primary: !models.some((m) => kindOf(m) === specs[initial].kind),
            }
          : { name: '', scopes: ['image'] };
    delete d.mask;
    if (copy) {
      delete d.id;
      d.alias = tab === 1 ? '' : undefined;
      d.name += ' 副本';
      d.primary = false;
      d.enabled = false;
    }
    if (tab === 1) setVoices(voiceList(d).join(', '));
    setEditing(!!row && !copy);
    setDraft(d);
    setHeaderText(pretty(d.template?.headers || {}));
    setRaw(pretty(d.template));
    setMessage('');
    setPreview('');
    setDocs('');
    setGenerated(false);
  }
  const currentVendor: Vendor = conns.find((c: any) => c.id === draft?.connection)?.vendor ?? '自定义';
  const kind: Capability | undefined = tab === 1 && draft ? kindOf(draft) : undefined;
  function applyProtocol(protocol: Protocol, connection = draft.connection) {
    const vendor: Vendor = conns.find((x: any) => x.id === connection)?.vendor ?? '自定义';
    const next = defaults(protocol, vendor);
    update({
      ...next,
      connection,
      primary: !models.some((m) => m.alias !== draft.alias && kindOf(m) === specs[protocol].kind),
    });
    setVoices(next.voices?.join(', ') || '');
    setHeaderText('{}');
    setRaw(pretty(next.template));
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
      if (tab === 1) {
        delete value.voices;
        if (kind === 'speech' || kind === 'realtime') {
          value.voices = [...new Set(voices.split(/[,，\s]+/).filter(Boolean))];
          if (!value.voices.length) throw new Error('请配置至少一种音色');
        }
      }
      if (tab === 1 && !value.alias && !editing)
        value.alias = value.upstream.replace(/[^A-Za-z0-9_.-]/g, '-');
      if (tab === 1 && !value.name) value.name = value.upstream;
      if (tab === 1 && mode === 'preview') setDraft({ ...draft, name: value.name, alias: value.alias });
      if (tab === 1) {
        try {
          value.template = JSON.parse(raw);
          if (kind !== 'image') value.template.headers = JSON.parse(headerText);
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
      if (editing && tab < 2) {
        const before =
          tab === 0
            ? conns.find((c: any) => c.id === value.id)
            : models.find((m) => m.alias === value.alias);
        const fields = tab === 0 ? ['vendor', 'base'] : ['protocol', 'upstream', 'connection'];
        if (
          before &&
          fields.some((k) => before[k] !== value[k]) &&
          !confirm('修改后需重新设置关联模型的价格。设有预算的项目会暂停调用这些模型，继续保存？')
        )
          return;
      }
      const result = await api(paths[tab], value, tab === 1 && editing ? 'PUT' : 'POST');
      if (result.secret) setSecret(result.secret);
      setDraft(null);
      await load();
      refresh();
      notify('已保存');
      if (tab === 0 && !editing) {
        prefer(result.id);
        setTab(1);
      }
      setFilter('');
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
            '每类能力可独立设置默认模型。文本模型也可用于图像提示词助手。',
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
              <button
                title={isImage(x) ? '实际调用测试' : '打开工作台'}
                disabled={!x.enabled || !conns.some((c: any) => c.id === x.connection && c.enabled)}
                onClick={() => (isImage(x) ? test(x) : tryModel(x))}
              >
                <FlaskConical />
                {isImage(x) ? '测试' : '试用'}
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
            文本和语音 TypeScript ↓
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
      {draft && (
        <Modal
          title={(editing ? '编辑' : tab === 2 ? '签发' : '新建') + (tab === 2 ? '项目令牌' : tabs[tab])}
          close={() => setDraft(null)}
          wide={tab === 1}
        >
          <div className="fields">
            {tab === 0 && (
              <label className="full">
                厂商预设
                <select
                  aria-label="厂商预设"
                  value={draft.vendor ?? '自定义'}
                  onChange={(e) => {
                    const vendor = e.target.value as Vendor;
                    const { base, auth } = providers[vendor];
                    update({
                      vendor,
                      base,
                      auth,
                      name:
                        !draft.name || draft.name === draft.vendor
                          ? vendor === '自定义'
                            ? ''
                            : vendor
                          : draft.name,
                    });
                  }}
                >
                  {vendors.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            )}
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
                  {draft.vendor === '阿里百炼' && (
                    <p>
                      北京旧版域名仅供兼容。新模型请换成控制台的业务空间专属 HTTPS
                      域名，实时语音自动切换到 WSS。
                    </p>
                  )}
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
                    onChange={(e) => {
                      const id = e.target.value;
                      const vendor: Vendor = conns.find((c: any) => c.id === id)?.vendor ?? '自定义';
                      if (!editing && !draft.upstream) applyProtocol(providers[vendor].protocols[0], id);
                      else update({ connection: id });
                    }}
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
                      applyProtocol(e.target.value as Protocol);
                    }}
                  >
                    {capabilitiesList.map((k) => (
                      <optgroup key={k} label={labels[k]}>
                        {protocols
                          .filter((x) => specs[x].kind === k)
                          .map((x) => (
                            <option key={x} value={x}>
                              {labels[k]} · {protocolLabel(x)}
                              {currentVendor !== '自定义' &&
                              providers[currentVendor].protocols.includes(x)
                                ? ' ✓'
                                : ''}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
                {field(
                  'upstream',
                  '上游模型 ID',
                  draft.protocol === 'Gemini' ? '例如 gemini-3.1-flash-image' : '厂商提供的模型名',
                )}
                {draft.protocol === 'Gemini' && (
                  <p className="full">
                    Nano Banana 请填写对应的 Gemini 模型 ID。不同版本支持的尺寸有差异，可在高级配置调整。
                  </p>
                )}
                {currentVendor !== '自定义' &&
                  !providers[currentVendor].protocols.includes(draft.protocol) && (
                    <p className="warning full">该协议不在当前厂商的推荐列表，请检查认证与路径。</p>
                  )}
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
                {(kind === 'speech' || kind === 'realtime') && (
                  <label className="full">
                    可用音色 ID · 第一项为默认
                    <input
                      aria-label="音色列表"
                      value={voices}
                      onChange={(e) => {
                        setVoices(e.target.value);
                        setPreview('');
                      }}
                    />
                    <p>以逗号分隔。按所选模型实际支持的音色调整。</p>
                  </label>
                )}
                {(kind === 'text' || kind === 'realtime') && (
                  <>
                    <label className="full">
                      {kind === 'text'
                        ? '图像助手系统提示词（独立文本调用不附加）'
                        : '实时语音系统提示词'}
                      <textarea
                        value={draft.system}
                        onChange={(e) => update({ system: e.target.value })}
                      />
                    </label>
                    {kind === 'text' && check('vision', '开启视觉能力')}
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
                {kind === 'image' ? (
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
                ) : (
                  kind !== 'realtime' && (
                    <details className="full">
                      <summary>自定义请求头</summary>
                      <p>填写一个 JSON 对象，密钥请用 {'{{apiKey}}'} 占位符。</p>
                      <textarea
                        value={headerText}
                        onChange={(e) => {
                          setHeaderText(e.target.value);
                          setPreview('');
                        }}
                      />
                    </details>
                  )
                )}
              </>
            )}
            {tab === 2 && (
              <div className="full">
                <h3>允许调用</h3>
                <div className="scopes">
                  {capabilitiesList.map((k) => (
                    <label key={k} className="check">
                      <input
                        type="checkbox"
                        checked={draft.scopes.includes(k)}
                        onChange={(e) =>
                          update({
                            scopes: e.target.checked
                              ? [...draft.scopes, k]
                              : draft.scopes.filter((s: string) => s !== k),
                          })
                        }
                      />
                      {labels[k]}
                    </label>
                  ))}
                </div>
              </div>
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
