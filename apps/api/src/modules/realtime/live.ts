import { pcm } from '@gateway/contracts/operations.ts';
import { LiveTurns } from './turns.ts';
export { sessionTokens } from './turns.ts';
import { beginCall, endCall } from '../billing/billing.ts';
import type { Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { apiInputs, sessionInput } from '@gateway/contracts';
import {
  Fault,
  incoming,
  parseUniqueObject,
  livePlan,
  requireThat,
  selectVoice,
} from '@gateway/ai-core';
import { acquire } from '@api/common/concurrency.ts';
import type { Transcription } from '@gateway/contracts/realtime.ts';
import { supportsTranscripts } from '../models/realtime-catalog.ts';
import {
  checkStudioTarget,
  currentTarget,
  studioTarget,
  withConfiguration,
  capture,
} from '../models/verification.ts';
import { readModel, resolveModel } from '../models/models.service.ts';
import { hash, one } from '@api/database/db.ts';
import { target, publicLookup } from '@api/common/http.ts';

type Ticket = {
  accept?: ReturnType<typeof capture>;
  request: string;
  owner: string;
  model: string;
  voice?: string;
  instructions?: string;
  auto: boolean;
  transcription?: Transcription;
  binding?: string;
  expires: number;
  version: string;
};
const tickets = new Map<string, Ticket>();
const ttl = 30000;
export async function issueTicket(
  owner: string,
  request: string,
  raw: unknown,
  verify = false,
  targetRef?: string,
) {
  const input =
    owner === 'studio'
      ? sessionInput.parse(raw)
      : { ...apiInputs.realtime.parse(raw), model: undefined };
  const { transcription } = input;
  requireThat(
    (!!transcription && owner === 'studio') === (targetRef !== undefined),
    '请核对转录目标',
  );
  const { m, c, credentialVersion, accept, binding } = transcription
    ? await withConfiguration(async () => {
        if (owner === 'studio') checkStudioTarget(input.model, targetRef);
        const { m, c, secret } = await readModel(input.model, 'realtime');
        requireThat(supportsTranscripts(m, c), '该目标不支持分轮转录', 422, 'UNAVAILABLE');
        return {
          m,
          c,
          credentialVersion: hash(secret ?? ''),
          binding: studioTarget(m.alias),
          accept: verify ? capture(m.alias) : undefined,
        };
      })
    : { ...(await resolveModel(input.model, 'realtime', verify)), binding: undefined };
  const { inputRate, outputRate } = livePlan(c, m, '', input.voice, undefined, transcription);
  requireThat(tickets.size < 128, '待连接会话过多', 429, 'BUSY');
  const ticket = randomBytes(32).toString('hex'),
    digest = hash(ticket);
  tickets.set(digest, {
    accept,
    transcription,
    binding,
    owner,
    request,
    model: m.alias,
    voice: input.voice,
    instructions: input.instructions,
    auto: input.mode === 'auto',
    expires: Date.now() + ttl,
    version: hash(JSON.stringify([m, c, credentialVersion])),
  });
  setTimeout(() => tickets.delete(digest), ttl).unref();
  return {
    ticket,
    path: '/v1/realtime',
    expiresIn: ttl / 1000,
    inputRate,
    outputRate,
    ...pcm,
    ...(transcription ? { transcription } : {}),
  };
}
async function modelUnchanged(t: Ticket) {
  if (t.binding && !currentTarget(t.model, t.binding)) return false;
  const row = await one(
    `select m.cfg model,c.cfg conn,c.secret from models m join connections c on m.cid=c.id where m.alias=$1`,
    [t.model],
  );
  return !!row && hash(JSON.stringify([row.model, row.conn, hash(row.secret ?? '')])) === t.version;
}
export function attachLive(server: Server) {
  const ws = new WebSocketServer({
    noServer: true,
    maxPayload: 48000,
    perMessageDeflate: false,
    handleProtocols: () => 'gateway.v1',
  });
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const h = req.headers,
      offered = h['sec-websocket-protocol']?.split(',').map((x) => x.trim()) ?? [];
    const reject = () => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    if (
      req.url !== '/v1/realtime' ||
      h.authorization !== undefined ||
      (h['sec-fetch-site'] !== undefined &&
        !['same-origin', 'none'].includes(String(h['sec-fetch-site']))) ||
      !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h.host ?? '') ||
      (h.origin !== undefined && h.origin !== 'http://' + h.host) ||
      offered.length !== 2 ||
      offered[0] !== 'gateway.v1' ||
      !/^ticket\.[a-f0-9]{64}$/.test(offered[1])
    ) {
      reject();
      return;
    }
    const digest = hash(offered[1].slice(7)),
      ticket = tickets.get(digest);
    if (
      !ticket ||
      ticket.expires <= Date.now() ||
      (ticket.owner === 'studio' && !h.origin) ||
      (ticket.transcription &&
        ['x-verify-capability', 'x-studio', 'x-studio-target'].some((name) => name in h))
    ) {
      reject();
      return;
    }
    tickets.delete(digest);
    ws.handleUpgrade(req, socket, head, (client) => {
      void bridge(client, ticket);
    });
  });
}
// 单帧就超过本机发送队列上限时也必须在入队前拒绝。
export function sendLiveFrame(
  socket: Pick<WebSocket, 'readyState' | 'bufferedAmount' | 'send'>,
  side: 'upstream' | 'client',
  frame: string | Buffer,
) {
  const max = side === 'upstream' ? 512000 : 1048576;
  requireThat(
    socket.readyState === WebSocket.OPEN && socket.bufferedAmount + Buffer.byteLength(frame) <= max,
    '实时音频发送拥塞',
    502,
    'CONGESTION',
  );
  socket.send(frame);
}

async function bridge(client: WebSocket, t: Ticket) {
  let remote: WebSocket | undefined,
    release: (() => void) | undefined,
    closed = false;
  let turns: LiveTurns | undefined;
  let finish: ((code?: string) => void) | undefined;
  const send = (msg: unknown) => {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(msg));
  };
  let callId: string | undefined, limit: NodeJS.Timeout | undefined;
  function stop(error?: string, code?: string) {
    if (closed) return;
    closed = true;
    clearInterval(watch);
    clearTimeout(idle);
    clearTimeout(limit);
    release?.();
    if (callId) {
      if (
        code &&
        (['UPSTREAM', 'UPSTREAM_CLOSED', 'UPSTREAM_RESPONSE', 'HANDSHAKE_TIMEOUT'].includes(code) ||
          (code === 'TIMEOUT' && turns?.waitingForReply))
      )
        finish?.(code);
      void endCall(t.owner, callId, {
        units: turns?.units,
        code: code ?? (error || !turns ? 'SESSION' : undefined),
      }).catch(() => console.error('实时语音调用状态记录失败'));
    }
    if (error)
      send({ type: 'error', message: error, code: code ?? 'SESSION', requestId: t.request });
    client.close(error ? 1011 : 1000);
    remote?.terminate();
  }
  let idle = setTimeout(() => stop('上游握手超时', 'HANDSHAKE_TIMEOUT'), 15000);
  function reset(ms = 90000) {
    clearTimeout(idle);
    idle = setTimeout(() => stop('会话等待超时', 'TIMEOUT'), ms);
  }

  const watch = setInterval(async () => {
    try {
      if (!(await modelUnchanged(t))) stop('模型配置已变更', 'CONFIG_CHANGED');
    } catch {
      stop('无法检查模型配置', 'CONFIG_CHECK');
    }
  }, 3000);
  client.on('close', (code) =>
    stop(undefined, code === 1000 || code === 1005 ? undefined : 'DISCONNECTED'),
  );
  client.on('error', () => stop(undefined, 'DISCONNECTED'));
  client.on('message', (data, binary) => {
    if (closed) return;
    try {
      if (!binary) {
        const frame = parseUniqueObject(data.toString());
        requireThat(
          frame &&
            'type' in frame &&
            typeof frame.type === 'string' &&
            Object.keys(frame).length === 1,
          '无效控制帧',
        );
        const { type } = frame;
        if (type === 'close') {
          // 主动断开套接字和明确结束会话沿用各自计量规则，只有后者确认本次验证。
          if (t.transcription && turns?.waitingForReply) return stop(undefined, 'CANCELLED');
          if (turns?.completedAudio) finish?.();
          return stop();
        }
        requireThat(turns, '尚未就绪');
        turns.control(type);
      } else {
        requireThat(turns && Buffer.isBuffer(data), '无效音频');
        turns.pcm(data);
      }
    } catch (e) {
      if (e instanceof Fault && e.code === 'CONGESTION') stop('实时音频发送拥塞', 'CONGESTION');
      else stop('请在就绪后按协议发送 0.1 到 60 秒单声道 PCM', 'FRAME');
    }
  });
  try {
    const { c, m, key, credentialVersion } = await resolveModel(
      t.owner === 'local' && t.transcription ? undefined : t.model,
      'realtime',
    );
    requireThat(
      hash(JSON.stringify([m, c, credentialVersion])) === t.version,
      '模型已变更',
      409,
      'UNAVAILABLE',
    );
    if (closed) return;
    release = acquire(c);
    const plan = livePlan(c, m, key, t.voice, t.instructions, t.transcription);
    const url = target(plan.url);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const accept = () =>
      beginCall({
        owner: t.owner,
        request: t.request,
        m,
        c,
        credentialVersion,
        source: 'realtime',
        beforeAccept: async () => {
          requireThat(
            !closed && client.readyState === WebSocket.OPEN,
            '客户端已断开',
            499,
            'CANCELLED',
          );
          requireThat(
            !t.binding || currentTarget(t.model, t.binding),
            '模型已变更',
            409,
            'UNAVAILABLE',
          );
        },
      });
    callId = await (t.transcription ? withConfiguration(accept) : accept());
    if (closed) {
      await endCall(t.owner, callId, { code: 'CANCELLED' });
      return;
    }
    const conditions = {
      mode: t.auto ? ('auto' as const) : ('manual' as const),
      voice: selectVoice(m, t.voice, c.base),
    };
    finish = t.accept?.(
      t.transcription
        ? {
            operation: 'realtime_transcript',
            conditions: { ...conditions, transcription: t.transcription },
          }
        : { operation: 'realtime', conditions },
    );
    const upstream = (remote = new WebSocket(url, {
      headers: plan.headers,
      agent: false,
      family: 4,
      lookup: publicLookup,
      followRedirects: false,
      handshakeTimeout: 12000,
      maxPayload: 2097152,
      perMessageDeflate: false,
    }));
    const push = (msg: unknown) => sendLiveFrame(upstream, 'upstream', JSON.stringify(msg));
    upstream.on('error', () => stop('无法连接实时模型，请检查地址、凭据和协议', 'UPSTREAM'));
    upstream.on('close', () => stop('上游已结束会话', 'UPSTREAM_CLOSED'));
    upstream.on('open', () => {
      if (plan.gem && !closed) {
        try {
          push(plan.setup);
        } catch {
          stop('无法配置实时模型', 'UPSTREAM');
        }
      }
    });
    let configured = false;
    upstream.on('message', (data, binary) => {
      if (closed) return;
      try {
        const msg = t.transcription
          ? parseUniqueObject(data.toString())
          : JSON.parse(data.toString());
        if (t.transcription) {
          requireThat(!binary && msg && typeof msg.type === 'string', '上游帧异常');
          if (turns?.captions) return turns.captions.receive(msg);
          requireThat(
            msg.type === (configured ? 'session.updated' : 'session.created'),
            '上游未就绪',
          );
        }
        for (const e of incoming(plan, msg)) {
          if (!turns && e.type === 'configure') {
            configured = true;
            push(plan.setup);
          } else if (!turns && e.type === 'ready') {
            turns = new LiveTurns(
              plan,
              t.auto,
              c.timeout * 1000,
              {
                upstream: push,
                reset,
                notify: (msg) => {
                  if (msg && typeof msg === 'object' && 'text' in msg)
                    requireThat(
                      typeof msg.text === 'string' && (!key || !msg.text.includes(key)),
                      '转录异常',
                    );
                  sendLiveFrame(client, 'client', JSON.stringify(msg));
                },
                play: (data) => {
                  requireThat(typeof data === 'string', '无效音频');
                  const pcm = Buffer.from(data, 'base64');
                  requireThat(!t.transcription || pcm.toString('base64') === data, '无效音频');
                  requireThat(pcm.length > 0 && pcm.length % 2 === 0, '无效音频');
                  sendLiveFrame(client, 'client', pcm);
                },
              },
              t.transcription,
            );
            limit = setTimeout(() => stop('本次会话已达 10 分钟', 'SESSION_LIMIT'), 600000);
            reset();
            send({
              type: 'ready',
              inputRate: plan.inputRate,
              outputRate: plan.outputRate,
              ...(t.transcription ? { transcription: t.transcription } : {}),
            });
          } else {
            if (e.type === 'transcript')
              requireThat(
                typeof e.data === 'string' && (!key || !e.data.includes(key)),
                '转录异常',
              );
            turns?.receive(e);
          }
        }
      } catch (e) {
        if (e instanceof Fault && e.code === 'CONGESTION')
          return stop('实时音频发送拥塞', 'CONGESTION');
        stop('实时模型响应异常，请核对模型 ID、音色和协议', 'UPSTREAM_RESPONSE');
      }
    });
  } catch (e) {
    if (e instanceof Fault && e.code === 'BUSY') stop('连接繁忙，请稍后重新领票', 'BUSY');
    else if (e instanceof Fault && e.code === 'UNAVAILABLE')
      stop('模型配置已变更，请重新领票', 'CONFIG_CHANGED');
    else stop('无法启动会话，请检查模型配置', 'START_FAILED');
  }
}
