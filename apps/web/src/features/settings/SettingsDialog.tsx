import React from 'react';
import { Check, Eye } from 'lucide-react';
import { labels } from '@gateway/contracts/catalog';
import { KeyDestination } from './KeyDestination';
import { Modal } from '../../components/Modal';
import { useSettingsForm, type ModelProps } from './useSettingsForm';
import { ModelFields } from './ModelFields';

export function ModelDialog(props: ModelProps & { following: string }) {
  const form = useSettingsForm(props);
  const { busy, editing, message, preview, submit } = form;
  return (
    <Modal wide close={props.close} title={editing ? '编辑模型' : `新增${labels[props.kind]}模型`}>
      <div className="imageSetup">
        <fieldset disabled={busy}>
          <ModelFields form={form} hasKey={editing && !!props.row?.endpoint.mask} />
        </fieldset>
        {props.following && form.draft.protocol !== 'Qwen ASR Realtime' && (
          <p>更改基础默认会同时影响{props.following}。</p>
        )}
        {preview && (
          <>
            <h3>本地校验通过 · 未发出请求</h3>
            <pre id="preview">{preview}</pre>
          </>
        )}
        <footer>
          {editing && props.row?.endpoint.mask && !form.draft.key.trim() && !form.draft.clear && (
            <KeyDestination previous={props.row.endpoint} url={form.requestUrl} />
          )}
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
