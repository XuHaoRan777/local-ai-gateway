import React, { useState } from 'react';
import { ChevronRight, Check, Route } from 'lucide-react';
import {
  defaultKinds,
  isSpecial,
  type Purpose,
  type PurposeDefault,
} from '@gateway/contracts/purposes';
import type { Capability } from '@gateway/contracts/catalog';
import { api } from '../../api/studio';
import type { SavedModel } from './modelConfig';
import './purpose-defaults.css';

export const purposeNames: Record<Purpose, string> = {
  chat: '普通文本',
  vision: '图文理解',
  structured: '纯文本 JSON',
  chat_stream: '文本流',
  chat_tools: '工具调用',
  image_detect: '目标定位',
  image_generate: '文生图',
  image_edit: '图生图',
  speech: '整段合成',
  speech_stream: '流式合成',
  speech_alignment: '字级时间轴',
  transcription: '文件转写',
  transcription_detailed: '增强转写',
  transcription_job: '长录音任务',
  realtime: '实时对话',
  realtime_transcript: '分轮转录',
  realtime_asr: '独立实时识别',
};
export const condition: Record<Purpose, string> = {
  chat: '整段文字回复',
  vision: '任一轮有图片，含图文 JSON',
  structured: '无图的 JSON 对象或严格结构',
  chat_stream: '仅纯文字，不含工具',
  chat_tools: '声明工具及后续回填，仅整段文字',
  image_detect: '单图视觉估算，需识图和严格结构',
  image_generate: '无参考图',
  image_edit: '需支持本地参考图',
  speech: '一次返回完整音频',
  speech_stream: '边合成边返回音频',
  speech_alignment: '同次合成，限支持对齐的音色和格式',
  transcription: '仅上传文件',
  transcription_detailed: '同步上传并传入增强选项',
  transcription_job: '异步提交，含基础与增强',
  realtime: '普通语音会话',
  realtime_transcript: '显式选择本人、模型或双向',
  realtime_asr: '仅识别，不生成回复',
};
export const reasonNames = {
  selected: '可调用',
  missing: '未设默认',
  off: '已单独停用',
  model_disabled: '模型已停用',
  connection_disabled: '连接已停用',
  conflict: '多个默认项冲突',
  unsupported: '不支持此组合',
};
export function forCategory(kind: Capability, all: PurposeDefault[]) {
  return all.filter(({ base }) =>
    base === 'realtime_asr' ? kind === 'transcription' : defaultKinds[base] === kind,
  );
}
export const followers = (entries: PurposeDefault[]) =>
  entries
    .filter((p) => p.source === 'inherited')
    .map((p) => purposeNames[p.purpose])
    .join('、');

function valueOf(row: PurposeDefault) {
  return row.source === 'assigned'
    ? 'assign:' + row.configuredAlias
    : row.source === 'off'
      ? 'off'
      : 'inherit';
}

export function PurposeDefaults({
  entries,
  models,
  reload,
}: {
  entries: PurposeDefault[];
  models: SavedModel[];
  reload: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<{ row: PurposeDefault; value: string }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const following = followers(entries);
  const unavailable = entries.filter((p) => p.status !== 'callable').length;
  const name = (id: string) => {
    const label = models.find((m) => m.alias === id)?.name;
    return label && label !== id ? label + ' · ' + id : id;
  };
  async function save(row: PurposeDefault, value: string) {
    const alias = value.startsWith('assign:') ? value.slice(7) : undefined;
    setBusy(true);
    try {
      await api(
        'purpose-defaults',
        {
          purpose: row.purpose,
          mode: alias ? 'assign' : value,
          alias,
          revision: row.revision,
        },
        'PUT',
      );
      setMessage(purposeNames[row.purpose] + '已更新，后续请求生效。');
    } catch (error: any) {
      setMessage(error.status === 409 ? '配置已变化，已刷新。请核对后重新选择。' : error.message);
    } finally {
      setDraft(undefined);
      await reload();
      setBusy(false);
    }
  }
  return (
    <details className="purposeDefaults">
      <summary>
        <Route />
        <strong>用途默认项</strong>
        <span>
          {following
            ? '跟随' + purposeNames[entries[0].base] + '的用途有' + following
            : '各用途独立设置'}
        </span>
        {unavailable > 0 && <small>{unavailable} 项不可用</small>}
        <ChevronRight />
      </summary>
      <div className="purposeAdvice">
        仅影响本机
        API。一次请求只用一个模型，组合不支持或指定项失效时不会改投。基础默认在下方模型表中切换。
      </div>
      {entries.map((row) => {
        const { purpose, base, configuredAlias, candidates } = row;
        const current = valueOf(row);
        const value = draft?.row === row ? draft.value : current;
        const bound =
          row.source === 'assigned' && configuredAlias && !candidates.includes(configuredAlias);
        return (
          <div className="purposeLine" key={purpose}>
            <div>
              <strong>{purposeNames[purpose]}</strong>
              <span>{condition[purpose]}</span>
            </div>
            <div>
              <span className={row.status === 'callable' ? 'purposeReady' : 'purposeBlocked'}>
                {reasonNames[row.reason]}
              </span>
              {configuredAlias && <span>{name(configuredAlias)}</span>}
            </div>
            {isSpecial(purpose) ? (
              <>
                <select
                  aria-label={purposeNames[purpose] + '默认模型'}
                  value={value}
                  disabled={busy}
                  onChange={(e) => {
                    setDraft({ row, value: e.target.value });
                    setMessage('');
                  }}
                >
                  <option value="inherit">跟随{purposeNames[base]}</option>
                  {bound && (
                    <option value={current} disabled>
                      指定 · {name(configuredAlias)}
                    </option>
                  )}
                  {candidates.map((id) => (
                    <option key={id} value={'assign:' + id}>
                      指定 · {name(id)}
                    </option>
                  ))}
                  <option value="off">单独停用</option>
                </select>
                <button
                  disabled={value === current || busy}
                  onClick={() => save(row, value)}
                  aria-label={'保存' + purposeNames[purpose]}
                >
                  <Check />
                  保存
                </button>
              </>
            ) : (
              <span>基础默认</span>
            )}
          </div>
        );
      })}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
