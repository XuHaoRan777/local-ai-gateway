import type { Units } from '@gateway/contracts/billing.ts';
import { beginCall, endCall, reportedTokens } from '../billing/billing.ts';
import type { Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { sessionInput } from '@gateway/contracts';
import { events, incoming, livePlan, type LivePlan, requireThat } from '@gateway/ai-core';
import { acquire } from '@api/common/concurrency.ts';
import { resolveModel } from '../models/models.service.ts';
import { hash, one } from '@api/database/db.ts';
import { target, publicLookup } from '@api/common/http.ts';

type Ticket = {
  request: string;
  owner: string;
  model: string;
  voice?: string;
  expires: number;
  version: string;
};
const tickets = new Map<string, Ticket>();
const ttl = 30000;
export async function issueTicket(owner: string, request: string, raw: unknown) {
  const input = sessionInput.parse(raw);
  const { m, c } = await resolveModel(input.model, 'realtime');
  const { inputRate, outputRate } = livePlan(c, m, '', input.voice);
  requireThat(tickets.size < 128, '待连接会话过多', 429, 'BUSY');
  const ticket = randomBytes(32).toString('hex'),
    digest = hash(ticket);
  tickets.set(digest, {
    owner,
    request,
    ...input,
    expires: Date.now() + ttl,
    version: hash(JSON.stringify([m, c])),
  });
  setTimeout(() => tickets.delete(digest), ttl).unref();
  return {
    ticket,
    path: '/v1/realtime',
    expiresIn: ttl / 1000,
    inputRate,
    outputRate,
    format: 'pcm_s16le',
    channels: 1,
  };
}
async function permitted(t: Ticket) {
  const row = await one(
    `select m.cfg model,c.cfg conn from models m join connections c on m.cid=c.id where m.alias=$1
 and ($2::text='studio' or exists (select 1 from tokens where enabled and id::text=$2 and 'realtime'=any(scopes)))`,
    [t.model, t.owner],
  );
  return !!row && hash(JSON.stringify([row.model, row.conn])) === t.version;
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
      !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h.host ?? '') ||
      (h.origin && h.origin !== 'http://' + h.host) ||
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
  let state: 'connect' | 'ready' | 'record' | 'reply' = 'connect',
    bytes = 0;
  const send = (msg: unknown) => {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(msg));
  };
  let callId: string | undefined, limit: NodeJS.Timeout | undefined;
  let units: Units | undefined;
  function stop(error?: string, code?: string) {
    if (closed) return;
    closed = true;
    clearInterval(watch);
    clearTimeout(idle);
    clearTimeout(limit);
    release?.();
    if (callId) {
      void endCall(t.owner, callId, {
        units,
        code: error || state === 'connect' ? (code ?? 'SESSION') : undefined,
      }).catch(() => console.error('实时语音调用状态记录失败'));
    }
    if (error) send({ type: 'error', message: error, code });
    client.close(error ? 1011 : 1000);
    remote?.terminate();
  }
  let idle = setTimeout(() => stop('上游握手超时'), 15000);
  function reset(ms = 90000) {
    clearTimeout(idle);
    idle = setTimeout(() => stop('会话等待超时'), ms);
  }

  const watch = setInterval(async () => {
    try {
      if (!(await permitted(t))) stop('项目权限或模型配置已变更');
    } catch {
      stop('权限验证失败');
    }
  }, 3000);
  client.on('close', () => stop());
  client.on('error', () => stop());
  try {
    requireThat(await permitted(t), '无权限');
    const { c, m, key } = await resolveModel(t.model, 'realtime');
    requireThat(hash(JSON.stringify([m, c])) === t.version, '模型已变更');
    if (closed) return;
    release = acquire(c);
    const plan: LivePlan = livePlan(c, m, key, t.voice);
    const url = target(plan.url);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    callId = await beginCall({ owner: t.owner, request: t.request, m, c, source: 'realtime' });
    if (closed) {
      await endCall(t.owner, callId, { code: 'CANCELLED' });
      return;
    }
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
      );
      upstream.send(JSON.stringify(msg));
    };
    upstream.on('error', () => stop('无法连接实时模型，请检查地址、凭据和协议'));
    upstream.on('close', () => stop('上游已结束会话'));
    upstream.on('open', () => {
      if (plan.gem && !closed) push(plan.setup);
    });
    upstream.on('message', (data) => {
      try {
        for (const e of incoming(plan, JSON.parse(data.toString()))) {
          if (e.type === 'configure') {
            if (state === 'connect') push(plan.setup);
            continue;
          }
          if (e.type === 'ready' && state === 'connect') {
            state = 'ready';
            limit = setTimeout(() => stop('本次会话已达 10 分钟', 'SESSION_LIMIT'), 600000);
            reset();
            send({ type: 'ready', inputRate: plan.inputRate, outputRate: plan.outputRate });
            continue;
          }
          if (e.type === 'audio') {
            requireThat(client.bufferedAmount < 1048576 && typeof e.data === 'string', '客户端拥塞');
            const pcm = Buffer.from(e.data, 'base64');
            requireThat(pcm.length > 0 && pcm.length % 2 === 0, '无效音频');
            client.send(pcm);
          } else if (e.type === 'transcript') {
            requireThat(typeof e.data === 'string' && (!key || !e.data.includes(key)), '转录异常');
            send(e);
          } else if (e.type === 'done' || e.type === 'interrupted') {
            if (e.type === 'done' && state === 'reply') {
              units = sessionTokens(units, reportedTokens(e.usage));
            }
            state = 'ready';
            reset();
            send({ type: e.type });
          }
        }
      } catch {
        stop('实时模型响应异常，请核对模型 ID、音色和协议');
      }
    });
    client.on('message', (data, binary) => {
      try {
        if (binary) {
          requireThat(
            state === 'record' &&
              Buffer.isBuffer(data) &&
              data.length % 2 === 0 &&
              data.length > 0 &&
              data.length <= plan.inputRate * 2,
            '音频格式错误',
          );
          bytes += data.length;
          requireThat(bytes <= plan.inputRate * 2 * 60, '发言太长');
          for (const event of events(plan, 'audio', data.toString('base64'))) push(event);
          return;
        }
        const { type } = JSON.parse(data.toString());
        if (type === 'close') return stop();
        if (type === 'start' && state === 'ready') {
          bytes = 0;
          state = 'record';
          reset(65000);
        } else if (type === 'commit' && state === 'record' && bytes >= plan.inputRate * 0.2) {
          state = 'reply';
          reset(Math.min(120000, Math.max(10000, c.timeout * 1000)));
        } else throw new Error();
        for (const event of events(plan, type)) push(event);
      } catch {
        stop('请在就绪后发送 0.1 到 60 秒单声道 PCM');
      }
    });
  } catch {
    stop('无法启动会话，请检查模型配置、并发和项目权限');
  }
}

// Only sum complete turn counters. Missing fields in different turns must not fill each other in.
export function sessionTokens(previous: Units | undefined, turn: Units): Units {
  const next = { ...turn };
  if (next.total == null && next.input != null && next.output != null)
    next.total = next.input + next.output;
  if (!previous) return next;
  const combined: Units = {};
  for (const key of ['input', 'output', 'total'] as const) {
    if (previous[key] != null && next[key] != null) combined[key] = previous[key] + next[key];
  }
  return combined;
}
