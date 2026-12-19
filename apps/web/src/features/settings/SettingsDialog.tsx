import { Check } from 'lucide-react';
import React from 'react';
import { Modal } from '../../components/Modal';
import { capabilitiesList, labels, providers, vendors, type Vendor } from '@gateway/contracts/catalog';
import { useSettingsForm, tabs, type DialogProps } from './useSettingsForm';
import { ModelFields } from './ModelFields';

export function SettingsDialog(props: DialogProps) {
  const { tab, close } = props;
  const form = useSettingsForm(props);
  const { editing, draft, update, message, preview, generated, busy, act } = form;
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
  return (
    <Modal
      title={(editing ? '编辑' : tab === 2 ? '签发' : '新建') + (tab === 2 ? '项目令牌' : tabs[tab])}
      close={close}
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
                  北京旧版域名仅供兼容。新模型请换成控制台的业务空间专属 HTTPS 域名，实时语音自动切换到
                  WSS。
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
  );
}
