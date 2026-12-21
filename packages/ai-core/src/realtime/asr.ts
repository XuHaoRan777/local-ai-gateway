import type { Connection, Model } from '../../../contracts/index.ts';
import { asrModel, asrProtocol } from '../../../contracts/catalog.ts';
import { asrLimits } from '../../../contracts/realtime.ts';
import { requireThat } from '../providers/request.ts';

export function asrPlan(c: Connection, m: Model, key: string) {
  requireThat(
    m.protocol === asrProtocol && m.upstream === asrModel && c.auth === 'bearer',
    '实时识别配置不匹配',
  );
  return {
    url: c.base + m.template.route + '?model=' + asrModel,
    headers: { Authorization: 'Bearer ' + key },
    inputRate: asrLimits.inputRate,
    setup: {
      type: 'session.update',
      session: {
        input_audio_format: 'pcm',
        sample_rate: asrLimits.inputRate,
        turn_detection: null,
      },
    },
  };
}

export function checkAsrHandshake(msg: any, configured: boolean) {
  const s = msg?.session;
  const failed = (x: any) =>
    x?.error != null ||
    ['failed', 'cancelled', 'canceled', 'incomplete', 'error'].includes(x?.status);
  requireThat(
    msg?.type === (configured ? 'session.updated' : 'session.created') &&
      s &&
      typeof s === 'object' &&
      !Array.isArray(s) &&
      !failed(msg) &&
      !failed(s),
    '识别握手异常',
  );
  if (!configured) return;
  requireThat(
    s.turn_detection === null &&
      ['pcm', 'pcm16'].includes(s.input_audio_format) &&
      (s.sample_rate === undefined || s.sample_rate === asrLimits.inputRate) &&
      (s.modalities === undefined ||
        (Array.isArray(s.modalities) && s.modalities.length === 1 && s.modalities[0] === 'text')),
    '识别音频配置不匹配',
  );
}

const prefix = 'conversation.item.input_audio_transcription.';
export function asrEvent(msg: any) {
  requireThat(typeof msg?.type === 'string', '识别事件异常');
  const type = msg.type;
  if (type === 'error' || type === prefix + 'failed') return { type: 'failure' } as const;
  requireThat(
    !msg.error && !['failed', 'cancelled', 'incomplete'].includes(msg.status),
    '识别事件异常',
  );
  if (type === 'session.finished') return { type: 'finished' } as const;
  if (type === 'conversation.item.created') return { type: 'created' } as const;
  const id: unknown = msg.item_id;
  requireThat(typeof id === 'string' && id.trim() && id.length <= 256, '缺少识别项标识');
  if (type === 'input_audio_buffer.committed') return { type: 'committed', id } as const;
  if (type === prefix + 'text') {
    requireThat(
      typeof msg.text === 'string' && (msg.stash === undefined || typeof msg.stash === 'string'),
      '临时稿格式异常',
    );
    return { type: 'partial', id, text: msg.text + (msg.stash ?? '') } as const;
  }
  requireThat(
    type === prefix + 'completed' && typeof msg.transcript === 'string' && msg.transcript.trim(),
    '未取得有效终稿',
  );
  return { type: 'final', id, text: msg.transcript as string } as const;
}
