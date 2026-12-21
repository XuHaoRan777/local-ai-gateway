import { useEffect, useRef, useState } from 'react';
import { preset, type Connection } from '@gateway/contracts';
import { protocolAuth, modelAuth } from '@gateway/contracts/presets';
import { asrProtocol, asrModel, specs, voiceList, type Capability, type Protocol } from '@gateway/contracts/catalog';
import { qwenFileModel, qwenFileProtocol } from '@gateway/contracts/qwen-file';
import { qwenAudio } from '@gateway/contracts/qwen-audio';
import { api } from '../../api/studio';
import {
  enabled,
  presetBase,
  providerLabel,
  firstModel,
  modelUrl,
  shownProtocol,
  qwenFormUrl,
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
  const previousQwenUrl = useRef('');
  const editing = !!row && !copy;
  const currentAnonymous = editing && row.endpoint.auth === 'none';
  const [draft, set] = useState(() => {
    const protocol =
      row ? shownProtocol(row) :
      (category === 'transcription'
        ? 'OpenAI Transcription'
        : category === 'speech'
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
      url: modelUrl(row),
      headers: JSON.stringify(modelHeaders(c, row), null, 2),
      voices: qwenAudio(protocol) ? '' : voiceList(row).join(', '),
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
  const qwen = qwenAudio(draft.protocol);
  const requestUrl = qwenFormUrl(draft.protocol, draft.upstream, draft.url);
  // 仅继承原模型的已存音色。切换型号时，自定义音色不能跨模型复用。
  const savedVoices =
    qwen && row?.protocol === draft.protocol && row.upstream === draft.upstream.trim()
      ? row.voices?.length
        ? row.voices
        : specs[draft.protocol].voices!
      : [];
  const choices = qwen?.choices(draft.upstream, requestUrl, savedVoices) ?? [];
  const chosen = choices.includes(draft.voices) ? draft.voices : choices[0] || '';

  useEffect(() => {
    if (preview) document.getElementById('preview')?.scrollIntoView({ block: 'center' });
  }, [preview]);
  function update(change: Partial<typeof draft>) {
    const next = { ...draft, ...change };
    if (qwenAudio(next.protocol) && (change.upstream !== undefined || change.protocol)) {
      next.url = qwenFormUrl(next.protocol, next.upstream, next.url);
      next.voices = '';
    }
    set(next);
    display('');
    warn('');
  }
  function applyProtocol(protocol: Protocol) {
    if (protocol === draft.protocol) return;
    if (qwen) previousQwenUrl.current = draft.url;
    const next = defaults(protocol);
    if (qwenAudio(protocol)) {
      const url = qwenFormUrl(protocol, '', draft.url);
      if (URL.canParse(url) && new URL(url).hostname.endsWith('.maas.aliyuncs.com')) next.url = url;
      else if (previousQwenUrl.current) next.url = previousQwenUrl.current;
    }
    if (protocol === qwenFileProtocol) {
      update({ ...next, upstream: qwenFileModel, url: '', key: '', clear: false,
        primary: editing ? draft.primary : false });
      return;
    }
    if (protocol === asrProtocol) {
      update({ ...next, upstream: asrModel, url: '', key: '', clear: false, enabled: false, primary: false });
      return;
    }
    update({ ...next, key: '', clear: false, primary: firstModel(models, protocol),
      ...(draft.protocol === asrProtocol || draft.protocol === qwenFileProtocol ? { upstream: '' } : {}) });
  }
  async function submit(check: boolean) {
    working(true);
    warn('');
    try {
      const upstream = draft.upstream.trim();
      if (!upstream) throw new Error('请填写上游模型 ID');
      const current = editing ? row.endpoint : undefined;
      const { base, route } = splitEndpoint(
        requestUrl.trim().replace(/^wss:\/\//, 'https://'),
        row?.endpoint,
      );
      const name = draft.name.trim() || upstream;
      const alias = stableAlias(draft.alias, upstream, models);
      if (qwen && !chosen) throw new Error('未匹配到系统音色，请从上游模型 ID 列表选择支持的型号');
      const retained = qwen?.ids.includes(upstream) ? qwen.custom(savedVoices) : savedVoices;
      const voices = qwen
        ? [...new Set([chosen, ...retained])]
        : [...new Set(draft.voices.split(/[,，\s]+/).filter(Boolean))];
      if (qwen && voices.length > 64)
        throw new Error('已保存的自定义音色已达上限，请选择其中一个作为默认音色');
      const hasVoice = kind === 'speech' || kind === 'realtime';
      if (hasVoice && voices.length === 0) throw new Error('请配置至少一种音色');
      let headers: Record<string, string> = {};
      let auth: Connection['auth'] = protocolAuth(draft.protocol);
      const enteredKey = !!draft.key.trim();
      if (draft.protocol === asrProtocol || draft.protocol === qwenFileProtocol) auth = 'bearer';
      else if (kind === 'realtime') {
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
        ...(hasVoice ? { voices } : {}),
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
    requestUrl,
    qwenVoices: qwen
      ? { models: qwen.ids, choices, labels: qwen.labels(choices), chosen }
      : undefined,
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
