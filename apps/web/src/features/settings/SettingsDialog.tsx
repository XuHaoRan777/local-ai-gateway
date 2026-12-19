import React, { useState } from 'react';
import { Check, Eye } from 'lucide-react';
import { capabilitiesList, labels } from '@gateway/contracts/catalog';
import { Modal } from '../../components/Modal';
import { api } from '../../api/studio';
import { useSettingsForm, type ModelProps } from './useSettingsForm';
import { ModelFields } from './ModelFields';
import type { TokenRow } from './modelConfig';

export function ModelDialog(props: ModelProps) {
  const form = useSettingsForm(props);
  const { busy, editing, message, preview, submit } = form;
  return (
    <Modal wide close={props.close} title={editing ? '编辑模型' : '新增文本或语音模型'}>
      <div className="imageSetup">
        <fieldset disabled={busy}>
          <ModelFields form={form} hasKey={editing && !!props.row?.endpoint.mask} />
        </fieldset>
        {preview && (
          <>
            <h3>本地校验通过 · 未发出请求</h3>
            <pre id="preview">{preview}</pre>
          </>
        )}
        <footer>
          {message && <strong role="status">{message}</strong>}
          <button disabled={busy} onClick={() => submit(true)}>
            <Eye />
            校验并预览
          </button>
          <i />
          <button className="primary" disabled={busy} onClick={() => submit(false)}>
            <Check />
            保存
          </button>
        </footer>
      </div>
    </Modal>
  );
}

export function TokenDialog({
  row,
  close,
  saved,
}: {
  row?: TokenRow;
  close: () => void;
  saved: (result: { secret?: string }) => Promise<void>;
}) {
  const [name, rename] = useState(row?.name ?? '');
  const [scopes, allow] = useState(row?.scopes ?? ['image']);
  const [enabled, toggle] = useState(row?.enabled ?? true);
  const [message, warn] = useState('');
  const [busy, working] = useState(false);
  async function save() {
    working(true);
    try {
      await saved(await api('tokens', row ? { id: row.id, name, scopes, enabled } : { name, scopes }));
    } catch (e: any) {
      warn(e.message);
    } finally {
      working(false);
    }
  }
  return (
    <Modal title={row ? '编辑项目令牌' : '签发项目令牌'} close={close}>
      <label>
        项目名称
        <input value={name} onChange={(e) => rename(e.target.value)} />
      </label>
      <h3>允许调用</h3>
      <div className="scopes">
        {capabilitiesList.map((k) => (
          <label key={k} className="check">
            <input
              type="checkbox"
              checked={scopes.includes(k)}
              onChange={(e) => allow(e.target.checked ? [...scopes, k] : scopes.filter((s) => s !== k))}
            />
            {labels[k]}
          </label>
        ))}
      </div>
      {row && (
        <label className="check">
          <input type="checkbox" checked={enabled} onChange={(e) => toggle(e.target.checked)} />
          启用
        </label>
      )}
      <footer>
        {message && <strong>{message}</strong>}
        <i />
        <button disabled={busy} className="primary" onClick={save}>
          <Check />
          保存
        </button>
      </footer>
    </Modal>
  );
}
