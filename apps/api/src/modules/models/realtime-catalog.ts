import type { Connection, Model } from '@gateway/contracts';
import { kindOf, voiceList } from '@gateway/contracts/catalog.ts';
import { pcm, realtimeLimits } from '@gateway/contracts/operations.ts';
import { omni38 } from '@gateway/contracts/qwen-omni.ts';
import {
  directions,
  transcriptNotice,
  type RealtimeTarget,
  type TranscriptCatalog,
} from '@gateway/contracts/realtime.ts';
import { testOnly } from '@api/common/http.ts';
import { enabled, type ModelRow } from './operations.ts';
import { studioTarget, transcriptVerification } from './verification.ts';

type Endpoint = Pick<Connection, 'auth' | 'base'>;
export function supportsTranscripts(m: Model, c: Endpoint) {
  if (
    m.protocol !== 'Qwen Omni Realtime' ||
    m.upstream !== omni38 ||
    c.auth !== 'bearer' ||
    Object.keys(m.template.headers).length
  )
    return false;
  const url = new URL(c.base);
  return testOnly
    ? url.origin === 'http://mock:9090'
    : /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(cn-beijing|ap-southeast-1)\.maas\.aliyuncs\.com$/.test(
        url.origin,
      );
}

const operation = 'realtime_transcript';
export function realtimeTargets(m: Model, c: Connection): RealtimeTarget[] {
  return enabled(m, c.enabled) && supportsTranscripts(m, c)
    ? [
        {
          operation,
          alias: m.alias,
          targetRef: studioTarget(m.alias),
          directions,
          notice: transcriptNotice,
        },
      ]
    : [];
}

export function transcriptCatalog(
  rows: (ModelRow & Endpoint & { timeout: number })[],
): TranscriptCatalog {
  const defaults = rows.filter(({ cfg }) => cfg.primary && kindOf(cfg) === 'realtime');
  const hidden = (status: 'unconfigured' | 'disabled' | 'unsupported'): TranscriptCatalog => ({
    operations: [{ operation, status }],
    verification: [],
  });
  if (!defaults.length) return hidden('unconfigured');
  if (defaults.length !== 1) return hidden('unsupported');
  const row = defaults[0];
  const { cfg, connected, base, timeout } = row;
  if (!enabled(cfg, connected)) return hidden('disabled');
  if (!supportsTranscripts(cfg, row)) return hidden('unsupported');
  return {
    operations: [
      {
        operation,
        status: 'callable',
        alias: cfg.alias,
        limits: {
          ...pcm,
          directions,
          modes: realtimeLimits.modes,
          interrupt: true,
          voices: voiceList(cfg, base),
          inputRate: 16000,
          outputRate: 24000,
          maxFrameMs: 1000,
          minTurnMs: 100,
          maxTurnMs: 60000,
          idleSeconds: 90,
          sessionSeconds: 600,
          replySeconds: timeout,
          inputRecognition: 'qwen3-asr-flash-realtime',
          notice: transcriptNotice,
        },
      },
    ],
    verification: directions.map((direction) => transcriptVerification(cfg.alias, direction)),
  };
}
