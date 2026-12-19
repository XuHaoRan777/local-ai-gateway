import { useEffect, useState } from 'react';
import { api } from '../../api/studio';
import type { Connection, Model } from '@gateway/contracts';
import { preset } from '@gateway/contracts/presets';
import {
  kindOf,
  specs,
  providers,
  voiceList,
  type Vendor,
  type Capability,
  type Protocol,
} from '@gateway/contracts/catalog';
export const tabs = ['连接', '模型', '项目接入'],
  paths = ['connections', 'models', 'tokens'];
const writing =
  '按要求写作或优化图像提示词，保留原意和指定细节，只输出建议文本。自由识图时直接回答问题。';
export const protocolLabel = (p: Protocol) =>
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

export type DialogOptions = { row?: Record<string, any>; copy: boolean };
export type DialogProps = {
  tab: number;
  conns: Connection[];
  models: Model[];
  options: DialogOptions;
  filter: string;
  preferred: string;
  saved: (result: { secret?: string; id: string }) => Promise<void>;
  close: () => void;
};
export type Form = ReturnType<typeof useSettingsForm>;
export function useSettingsForm({ tab, conns, models, options, filter, preferred, saved }: DialogProps) {
  const { row, copy } = options;
  const editing = !!row && !copy;
  const [draft, setDraft] = useState(() => {
    const c = conns.find((x) => x.id === preferred) || conns.find((x) => x.primary) || conns[0];
    const vendor: Vendor = c?.vendor ?? '自定义';
    const initial =
      providers[vendor].protocols.find((p) => specs[p].kind === filter) ??
      providers[vendor].protocols[0];
    const d: Record<string, any> = row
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
    return d;
  });
  const [voices, setVoices] = useState(() => (tab === 1 ? voiceList(draft as Model).join(', ') : ''));
  const [headerText, setHeaderText] = useState(() => pretty(draft.template?.headers || {}));
  const [raw, setRaw] = useState(() => pretty(draft.template));
  const [preview, setPreview] = useState(''),
    [message, setMessage] = useState(''),
    [docs, setDocs] = useState(''),
    [busy, setBusy] = useState(false),
    [generated, setGenerated] = useState(false);
  useEffect(() => {
    if (preview) document.getElementById('preview')?.scrollIntoView({ block: 'center' });
  }, [preview]);
  const helper = models
    .filter(
      (x) => kindOf(x) === 'text' && x.enabled && conns.some((c) => c.id === x.connection && c.enabled),
    )
    .sort((a, b) => Number(b.primary) - Number(a.primary))[0];
  const update = (patch: any) => {
    setDraft({ ...draft, ...patch });
    setPreview('');
    setMessage('');
  };
  const currentVendor: Vendor = conns.find((c) => c.id === draft?.connection)?.vendor ?? '自定义';
  const kind: Capability | undefined = tab === 1 && draft ? kindOf(draft as Model) : undefined;
  function applyProtocol(protocol: Protocol, connection = draft.connection) {
    const vendor: Vendor = conns.find((x) => x.id === connection)?.vendor ?? '自定义';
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
  async function act(mode: 'preview' | 'draft' | 'save') {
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
        const before: Record<string, any> | undefined =
          tab === 0 ? conns.find((c) => c.id === value.id) : models.find((m) => m.alias === value.alias);
        const fields = tab === 0 ? ['vendor', 'base'] : ['protocol', 'upstream', 'connection'];
        if (
          before &&
          fields.some((k) => before[k] !== value[k]) &&
          !confirm('修改后需重新设置关联模型的价格。设有预算的项目会暂停调用这些模型，继续保存？')
        )
          return;
      }
      const result = await api(paths[tab], value, tab === 1 && editing ? 'PUT' : 'POST');
      await saved(result);
    } catch (e: any) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  function route(key: 'route' | 'editRoute') {
    try {
      return JSON.parse(raw)[key] ?? '';
    } catch {
      return '';
    }
  }
  function changeRoute(key: 'route' | 'editRoute', value: string) {
    try {
      setRaw(pretty({ ...JSON.parse(raw), [key]: value }));
      setPreview('');
    } catch {
      setMessage('请检查模板语法');
    }
  }
  return {
    draft,
    editing,
    update,
    preview,
    message,
    act,
    generated,
    busy,
    model: {
      conns,
      kind,
      currentVendor,
      applyProtocol,
      route,
      changeRoute,
      setPreview,
      voices,
      setVoices,
      helper,
      docs,
      setDocs,
      raw,
      setRaw,
      headerText,
      setHeaderText,
    },
  };
}
