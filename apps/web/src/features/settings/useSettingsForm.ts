import { useEffect, useState } from 'react';
import { preset, type Connection } from '@gateway/contracts';
import { protocolAuth, modelAuth } from '@gateway/contracts/presets';
import { specs, voiceList, type Capability, type Protocol } from '@gateway/contracts/catalog';
import { api } from '../../api/studio';
import {
  enabled,
  presetBase,
  providerLabel,
  firstModel,
  fullUrl,
  modelHeaders,
  extractAuth,
  snapshot,
  splitEndpoint,
  stableAlias,
  type SavedModel,
} from './modelConfig';

export type ModelProps = {
  models: SavedModel[];
  kind: Exclude<Capability, 'image'>;
  row?: SavedModel;
  copy?: boolean;
  saved: () => Promise<void>;
  close: () => void;
};
const writing =
  '按要求写作或优化图像提示词，保留原意和指定细节，只输出建议文本。自由识图时直接回答问题。';
function defaults(protocol: Protocol) {
  const { kind, route, voices } = specs[protocol];
  return {
    protocol,
    system: kind === 'text' ? writing : '',
    vision: false,
    template: preset(protocol),
    url: presetBase(protocol) + route,
    voices: voices?.join(', ') || '',
    headers: '{}',
  };
}

export function useSettingsForm({ row, copy, kind: category, models, saved }: ModelProps) {
  const editing = !!row && !copy;
  const currentAnonymous = editing && row.endpoint.auth === 'none';
  const [draft, set] = useState(() => {
    const protocol =
      row?.protocol ??
      (category === 'speech'
        ? 'OpenAI Speech'
        : category === 'realtime'
          ? 'OpenAI Realtime'
          : 'Chat Completions');
    const d = {
      ...defaults(protocol),
      name: '',
      upstream: '',
      key: '',
      alias: '',
      timeout: 300,
      parallel: 2,
      enabled: true,
      primary: firstModel(models, protocol),
      clear: false,
    };
    if (!row) return d;
    const c = row.endpoint;
    return {
      ...d,
      name: row.name + (copy ? ' 副本' : ''),
      upstream: row.upstream,
      alias: copy ? '' : row.alias,
      system: row.system,
      vision: row.vision,
      template: row.template,
      url: fullUrl(c.base, row.template.route),
      headers: JSON.stringify(modelHeaders(c, row), null, 2),
      voices: voiceList(row).join(', '),
      timeout: c.timeout,
      parallel: c.parallel,
      enabled: !copy && enabled(row),
      primary: !copy && row.primary,
    };
  });
  const [message, warn] = useState('');
  const [preview, display] = useState('');
  const [busy, working] = useState(false);
  const kind = specs[draft.protocol].kind;
  useEffect(() => {
    if (preview) document.getElementById('preview')?.scrollIntoView({ block: 'center' });
  }, [preview]);
  function update(change: Partial<typeof draft>) {
    set({ ...draft, ...change });
    display('');
    warn('');
  }
  function applyProtocol(protocol: Protocol) {
    if (protocol === draft.protocol) return;
    update({ ...defaults(protocol), key: '', clear: false, primary: firstModel(models, protocol) });
  }
  async function submit(check: boolean) {
    working(true);
    warn('');
    try {
      const upstream = draft.upstream.trim();
      if (!upstream) throw new Error('请填写上游模型 ID');
      const current = editing ? row.endpoint : undefined;
      const { base, route } = splitEndpoint(
        draft.url.trim().replace(/^wss:\/\//, 'https://'),
        row?.endpoint,
      );
      const name = draft.name.trim() || upstream;
      const alias = stableAlias(draft.alias, upstream, models);
      const voices = [...new Set(draft.voices.split(/[,，\s]+/).filter(Boolean))];
      if (kind !== 'text' && voices.length === 0) throw new Error('请配置至少一种音色');
      let headers: Record<string, string> = {};
      let auth: Connection['auth'] = protocolAuth(draft.protocol);
      const enteredKey = !!draft.key.trim();
      if (kind === 'realtime') {
        if (current?.auth === 'none' && !enteredKey) auth = 'none';
        else if (row && row.protocol === draft.protocol && row.endpoint.auth !== 'none')
          auth = modelAuth(row.endpoint.auth, row);
      } else {
        try {
          headers = JSON.parse(draft.headers || '{}');
          if (
            !headers ||
            Array.isArray(headers) ||
            typeof headers !== 'object' ||
            !Object.values(headers).every((v) => typeof v === 'string')
          )
            throw new Error();
        } catch {
          throw new Error('请求头需为 JSON 对象，值必须为字符串');
        }
        auth = extractAuth(headers, current, enteredKey, auth);
      }
      const model = {
        name,
        alias,
        upstream,
        protocol: draft.protocol,
        enabled: draft.enabled,
        primary: draft.primary,
        system: draft.system,
        vision: draft.vision,
        template: { ...draft.template, route, headers },
        ...(kind === 'text' ? {} : { voices }),
      };
      const connection: Connection = {
        base,
        auth,
        enabled: draft.enabled,
        id: current?.id,
        ...providerLabel(base, current),
        primary: false,
        timeout: draft.timeout,
        parallel: draft.parallel,
      };
      if (draft.key.trim() && JSON.stringify({ connection, model }).includes(draft.key.trim()))
        throw new Error('请只在密钥栏中填写 API Key');
      if (check) {
        display(JSON.stringify(await api('preview', { model, connection }), null, 2));
        return;
      }
      await api(
        'models',
        {
          model,
          connection: { ...connection, key: draft.key, clear: draft.clear },
          previous: editing ? snapshot(row) : undefined,
        },
        editing ? 'PUT' : 'POST',
      );
      await saved();
    } catch (e: any) {
      warn(e.message);
    } finally {
      working(false);
    }
  }
  return {
    draft,
    editing,
    anonymous: currentAnonymous,
    update,
    applyProtocol,
    kind,
    preview,
    message,
    busy,
    submit,
  };
}
