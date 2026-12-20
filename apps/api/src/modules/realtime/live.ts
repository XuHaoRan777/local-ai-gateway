import { pcm } from '@gateway/contracts/operations.ts';
import { LiveTurns } from './turns.ts';
export { sessionTokens } from './turns.ts';
import { beginCall, endCall } from '../billing/billing.ts';
import type { Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { apiInputs, sessionInput } from '@gateway/contracts';
import { Fault, incoming, livePlan, requireThat, selectVoice } from '@gateway/ai-core';
import { acquire } from '@api/common/concurrency.ts';
import { resolveModel } from '../models/models.service.ts';
import { hash, one } from '@api/database/db.ts';
import { target, publicLookup } from '@api/common/http.ts';
import type { capture } from '../models/verification.ts';

type Ticket = {
  accept?: ReturnType<typeof capture>;
  request: string;
  owner: string;
  model: string;
  voice?: string;
  instructions?: string;
  auto: boolean;
  expires: number;
  version: string;
};
const tickets = new Map<string, Ticket>();
const ttl = 30000;
export async function issueTicket(owner: string, request: string, raw: unknown, verify = false) {
  const input =
    owner === 'studio'
      ? sessionInput.parse(raw)
      : { ...apiInputs.realtime.parse(raw), model: undefined };
  const { m, c, credentialVersion, accept } = await resolveModel(input.model, 'realtime', verify);
  const { inputRate, outputRate } = livePlan(c, m, '', input.voice);
  requireThat(tickets.size < 128, '待连接会话过多', 429, 'BUSY');
  const ticket = randomBytes(32).toString('hex'),
    digest = hash(ticket);
  tickets.set(digest, {
    accept,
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
  };
}
async function modelUnchanged(t: Ticket) {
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
    if (!ticket || ticket.expires <= Date.now() || (ticket.owner === 'studio' && !h.origin)) {
      reject();
      return;
    }
    tickets.delete(digest);
    ws.handleUpgrade(req, socket, head, (client) => {
      void bridge(client, ticket);
    });
  });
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
        const { type } = JSON.parse(data.toString());
        if (type === 'close') {
          // 主动断开套接字和明确结束会话沿用各自计量规则，只有后者确认本次验证。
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
    const { c, m, key, credentialVersion } = await resolveModel(t.model, 'realtime');
    requireThat(
      hash(JSON.stringify([m, c, credentialVersion])) === t.version,
      '模型已变更',
      409,
      'UNAVAILABLE',
    );
    if (closed) return;
    release = acquire(c);
    const plan = livePlan(c, m, key, t.voice, t.instructions);
    const url = target(plan.url);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    callId = await beginCall({
      owner: t.owner,
      request: t.request,
      m,
      c,
      credentialVersion,
      source: 'realtime',
    });
    if (closed) {
      await endCall(t.owner, callId, { code: 'CANCELLED' });
      return;
    }
    finish = t.accept?.({
      operation: 'realtime',
      conditions: { mode: t.auto ? 'auto' : 'manual', voice: selectVoice(m, t.voice, c.base) },
    });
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
    const push = (msg: unknown) => {
      requireThat(
        upstream.readyState === WebSocket.OPEN && upstream.bufferedAmount < 512000,
        '上游拥塞',
        502,
        'CONGESTION',
      );
      upstream.send(JSON.stringify(msg));
    };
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
    upstream.on('message', (data) => {
      if (closed) return;
      try {
        for (const e of incoming(plan, JSON.parse(data.toString()))) {
          if (!turns && e.type === 'configure') push(plan.setup);
          else if (!turns && e.type === 'ready') {
            turns = new LiveTurns(plan, t.auto, c.timeout * 1000, {
              upstream: push,
              reset,
              notify: (msg) => {
                requireThat(client.bufferedAmount < 1048576, '客户端拥塞');
                send(msg);
              },
              play: (data) => {
                requireThat(
                  client.bufferedAmount < 1048576 && typeof data === 'string',
                  '客户端拥塞',
                );
                const pcm = Buffer.from(data, 'base64');
                requireThat(pcm.length > 0 && pcm.length % 2 === 0, '无效音频');
                client.send(pcm);
              },
            });
            limit = setTimeout(() => stop('本次会话已达 10 分钟', 'SESSION_LIMIT'), 600000);
            reset();
            send({ type: 'ready', inputRate: plan.inputRate, outputRate: plan.outputRate });
          } else {
            if (e.type === 'transcript')
              requireThat(
                typeof e.data === 'string' && (!key || !e.data.includes(key)),
                '转录异常',
              );
            turns?.receive(e);
          }
        }
      } catch {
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
