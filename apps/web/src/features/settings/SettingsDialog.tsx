import { Check } from 'lucide-react';
import React, { useState } from 'react';
import { Modal } from '../../components/Modal';
import { capabilitiesList, labels, providers, vendors, type Vendor } from '@gateway/contracts/catalog';
import { useSettingsForm, tabs, type DialogProps } from './useSettingsForm';
import { ModelFields } from './ModelFields';

export function SettingsDialog(props: DialogProps) {
  const { tab, close } = props;
  const form = useSettingsForm(props);
  const { editing, draft, update, message, preview, generated, busy, act } = form;
  // Only suggest a preset for a new connection. Never reinterpret a saved or manual choice.
  const [suggestPreset, setSuggestPreset] = useState(!props.options.row);
  const hasKey = editing && !!props.options.row?.mask;
  const changedBase = hasKey && draft.base?.trim() !== props.options.row?.base;
  function changeBase(base: string) {
    if (!suggestPreset) return update({ base });
    const address = base.trim().replace(/\/$/, '');
    const vendor = vendors.find((v) => providers[v].base === address) ?? '自定义';
    update({ base, vendor, auth: providers[vendor].auth });
  }
  function field(k: string, label: string, placeholder = '', type = 'text', disabled = false) {
    return (
      <label>
        {label}
        <input
          type={type}
          autoComplete={type === 'password' ? 'new-password' : 'off'}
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
          onChange={(e) =>
            update(
              k === 'clear' && e.target.checked ? { clear: true, key: '' } : { [k]: e.target.checked },
            )
          }
        />
        {label}
      </label>
    );
  }
  return (
    <Modal
      title={(editing ? '编辑' : tab === 2 ? '签发' : '新建') + (tab === 2 ? '项目令牌' : tabs[tab])}
      close={close}
      wide={tab === 1}
    >
      <div className="fields">
        {tab === 0 ? (
          <>
            <div className="full">{field('name', '厂商名称', '例如 API易')}</div>
            <div className="full">
              <label>
                基础地址
                <input
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://api.example.com"
                  value={draft.base}
                  onChange={(e) => changeBase(e.target.value)}
                />
              </label>
              {draft.vendor === '阿里百炼' && (
                <p>新模型请使用百炼控制台提供的业务空间专属 HTTPS 域名。</p>
              )}
              <p>通常只填域名，接口路径在模型中设置。</p>
            </div>
            <div className="full">
              {field(
                'key',
                'API Key',
                changedBase
                  ? '更换基础地址需重填密钥'
                  : hasKey
                    ? '留空保留原密钥'
                    : '只填密钥，不加 Bearer',
                'password',
                !!draft.clear,
              )}
            </div>
            <details className="full connectionOptions">
              <summary>
                高级设置
                {draft.auth !== 'bearer' &&
                  ' · ' +
                    (draft.auth === 'none'
                      ? '无需认证'
                      : draft.auth === 'custom'
                        ? '自定义认证头'
                        : draft.auth)}
                {!draft.enabled && ' · 已停用'}
                {draft.clear && ' · 保存后清除密钥'}
              </summary>
              <div className="fields">
                <label>
                  厂商预设
                  <select
                    aria-label="厂商预设"
                    value={draft.vendor ?? '自定义'}
                    onChange={(e) => {
                      setSuggestPreset(false);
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
                <label>
                  认证方式
                  <select
                    aria-label="认证方式"
                    value={draft.auth}
                    onChange={(e) => {
                      setSuggestPreset(false);
                      update({ auth: e.target.value });
                    }}
                  >
                    <option value="bearer">Bearer · OpenAI</option>
                    <option value="x-goog-api-key">x-goog-api-key · Gemini</option>
                    <option value="x-api-key">x-api-key · Anthropic</option>
                    <option value="custom">自定义认证头</option>
                    <option value="none">无需认证</option>
                  </select>
                </label>
                {field('timeout', '超时（秒）', '1 – 600', 'number')}
                {field('parallel', '并发上限', '1 – 6', 'number')}
                <div className="row full">
                  {check('enabled', '启用')}
                  {check('primary', '设为默认')}
                  {hasKey && check('clear', '清除已保存的密钥')}
                </div>
              </div>
            </details>
          </>
        ) : (
          field('name', tab === 2 ? '项目名称' : '显示名称')
        )}
        {tab === 1 && <ModelFields form={form} field={field} check={check} />}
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
        {(tab === 1 || (tab === 2 && editing)) && (
          <div className="row full">
            {check('enabled', '启用')}
            {tab === 1 && check('primary', '设为默认')}
          </div>
        )}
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
  );
}
