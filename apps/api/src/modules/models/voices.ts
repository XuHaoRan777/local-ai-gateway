import type { PoolClient } from 'pg';
import { q } from '@api/database/db.ts';
import { requireThat } from '@gateway/ai-core';
import { qwenAudio } from '@gateway/contracts/qwen-audio.ts';
import { projectOwner } from '../projects/grants.ts';
import type { Model } from '@gateway/contracts';
import { kindOf, specs, voiceList } from '@gateway/contracts/catalog.ts';
import { realtimeLimits, speechLimits } from '@gateway/contracts/operations.ts';
import { voiceCapabilities, type VoiceEntry } from '@gateway/contracts/voices.ts';
import { omniModels } from '@gateway/contracts/qwen-omni.ts';
import { ttsVoices } from '@gateway/contracts/qwen-tts.ts';
import { voiceTags } from './voice-tags.ts';

export function voiceEntries(model: Model, base: string): VoiceEntry[] {
  const kind = kindOf(model);
  if (kind !== 'speech' && kind !== 'realtime') return [];
  const { protocol, upstream, alias } = model;
  const names: Record<string, string> | undefined =
    protocol === 'Qwen TTS'
      ? ttsVoices(upstream, base)
      : protocol === 'Qwen Omni Realtime'
        ? omniModels.get(upstream)
        : undefined;
  return [...new Set(voiceList(model, base))].map((id): VoiceEntry => {
    const known = names && Object.hasOwn(names, id);
    const identity = {
      alias,
      id,
      name: known ? names[id] : id,
      ...(known ? voiceTags(kind, upstream, id) : { languages: [], styles: [] }),
    };
    if (kind === 'realtime') {
      return {
        ...identity,
        kind,
        limitsSource: 'model',
        limits: {
          realtime: realtimeLimits,
          inputRate: specs[protocol].inputRate!,
          outputRate: 24000,
        },
      };
    }
    const caps = voiceCapabilities(model, id);
    const stream = speechLimits(caps, true);
    return {
      ...identity,
      kind,
      limitsSource: known && upstream.startsWith('qwen-audio-') ? 'voice' : 'model',
      limits: {
        maxInputLength: caps.maxInputLength,
        speed: caps.speed,
        speech: speechLimits(caps, false),
        ...(stream.formats.length ? { speech_stream: stream } : {}),
      },
    };
  });
}

// 保存时与回执认领在 models 锁内双向排斥。已停用的设计也不能从旧入口绕过。
export async function checkSavedVoices(m: Model, db?: PoolClient) {
  if (!m.voices?.length) return;
  const sql = 'select 1 from voice_designs where provider_voice_id=any($1::text[]) limit 1';
  const rows = db ? (await db.query(sql, [m.voices])).rows : await q(sql, [m.voices]);
  requireThat(!rows.length, '此音色不能用作模型配置', 422, 'VOICE');
}

// 仅保留原目录中可由协议内置表或千问精确型号、地域确认的音色，不补入其他配置。
export function systemVoices(m: Model, base: string) {
  const audio = qwenAudio(m.protocol);
  const known = audio ? audio.choices(m.upstream, base) : specs[m.protocol].voices ?? [];
  return voiceList(m, base).filter(id => known.includes(id));
}

export function permittedVoice(m: Model, base: string, voice?: string) {
  if (!projectOwner()) return voice;
  const choices = systemVoices(m, base);
  const chosen = voice ?? choices[0];
  requireThat(chosen && choices.includes(chosen), '此项目没有可用的所选系统音色', 422, 'VOICE');
  return chosen;
}
