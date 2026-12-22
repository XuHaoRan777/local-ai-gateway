import { access, checkMode, context, identify, type Grant } from '../projects/grants.ts';
import { permittedVoice } from '../models/voices.ts';
import { pcm } from '@gateway/contracts/operations.ts';
import { watchLive } from './watch.ts';
import { LiveTest } from '../capability-tests/live-test.ts';
import type { Attempt } from '../capability-tests/batch.ts';
import { LiveTurns } from './turns.ts';
export { sessionTokens } from './turns.ts';
import { beginCall, endCall } from '../billing/billing.ts';
import type { Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { apiInputs, sessionInput, type Model, type Connection } from '@gateway/contracts';
import {
  Fault,
  incoming,
  parseUniqueObject,
  livePlan,
  requireThat,
  selectVoice,
} from '@gateway/ai-core';
import { acquire } from '@api/common/concurrency.ts';
import {
  currentTarget,
  studioTarget,
  withConfiguration,
  capture,
} from '../models/verification.ts';
import { routeCurrent, type RouteSnapshot } from '../models/purpose-routing.ts';
import { resolveModel } from '../models/models.service.ts';
import { hash, one } from '@api/database/db.ts';
import { target, publicLookup } from '@api/common/http.ts';
import { diagnostic } from '@api/common/diagnostic.ts';
import { isProjectLimit } from '@gateway/contracts/projects.ts';

type Ticket = {
  grant: Grant;
  test?: LiveTest;
  details: boolean;
  accept?: ReturnType<typeof capture>;
  request: string;
  owner: string;
  model: string;
  voice?: string;
  instructions?: string;
  auto: boolean;
  binding?: string;
  route?: RouteSnapshot;
  expires: number;
  version: string;
};
const tickets = new Map<string, Ticket>();
const ttl = 30000;
function versionOf(route: RouteSnapshot | undefined, m: Model, c: Connection, credential: string) {
  const config = route?.owner ? { ...m, primary: undefined, editPrimary: undefined } : m;
  return hash(JSON.stringify([config, c, credential]));
}
function ticketPath(grant: Grant) {
  const prefix = grant.isolated && grant.owner === 'studio' ? '/studio' : '/v1';
  return prefix + '/realtime';
}
function reserve(ticket: Omit<Ticket, 'expires' | 'grant'>) {
  const grant = access();
  requireThat(tickets.size < 128, '待连接会话过多', 429, 'BUSY');
  const value = randomBytes(32).toString('hex');
  const digest = hash(value);
  tickets.set(digest, { ...ticket, grant, expires: Date.now() + ttl });
  const clear = () => {
    tickets.delete(digest);
    grant.signal.removeEventListener('abort', clear);
    ticket.test?.attempt.signal.removeEventListener('abort', clear);
  };
  setTimeout(clear, ttl).unref();
  grant.signal.addEventListener('abort', clear, { once: true });
  ticket.test?.attempt.signal.addEventListener('abort', clear, { once: true });
  return value;
}

export async function issueTicket(
  owner: string,
  request: string,
  raw: unknown,
  verify = false,
  details = false,
) {
  const input =
    owner === 'studio'
      ? sessionInput.parse(raw)
      : { ...apiInputs.realtime.parse(raw), model: undefined };
  const { m, c, credentialVersion, accept, route } = await resolveModel(input.model, 'realtime', verify);
  const voice = permittedVoice(m, c.base, input.voice);
  const { inputRate, outputRate } = livePlan(c, m, '', voice);
  const ticket = reserve({
    details,
    accept,
    route,
    owner,
    request,
    model: m.alias,
    binding: owner === 'studio' ? studioTarget(m.alias) : undefined,
    voice,
    instructions: input.instructions,
    auto: input.mode === 'auto',
    version: versionOf(route, m, c, credentialVersion),
  });
  return {
    ticket,
    path: ticketPath(access()),
    expiresIn: ttl / 1000,
    inputRate,
    outputRate,
    ...pcm,
  };
}
export function issueTestTicket(
  attempt: Attempt, selection: Awaited<ReturnType<typeof resolveModel>>, raw: unknown,
) {
  const { m, c, route, credentialVersion } = selection;
  const { model, mode, voice, instructions } = sessionInput.parse(raw);
  const plan = livePlan(c, m, '', voice, instructions);
  requireThat(model === m.alias, '测试目标失效', 409, 'UNAVAILABLE');
  attempt.check();
  const ticket = reserve({
    test: new LiveTest(attempt), owner: 'studio', request: attempt.request, model,
    details: true, auto: mode === 'auto', voice, instructions, route,
    binding: studioTarget(model), version: hash(JSON.stringify([m, c, credentialVersion])),
  });
  attempt.ticket();
  return { ticket, path: ticketPath(access()), expiresIn: ttl / 1000,
    inputRate: plan.inputRate, outputRate: plan.outputRate, ...pcm };
}

async function modelUnchanged(t: Ticket) {
  if (!t.grant.valid || (t.test && !t.test.valid())) return false;
  if (t.binding && !currentTarget(t.model, t.binding)) return false;
  if (t.route && !(await routeCurrent(t.route))) return false;
  const row = await one(
    `select m.cfg model,c.cfg conn,c.secret from models m join connections c on m.cid=c.id where m.alias=$1`,
    [t.model],
  );
  return !!row && versionOf(t.route, row.model, row.conn, hash(row.secret ?? '')) === t.version;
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
      h['x-studio-session'] !== undefined ||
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
      req.url !== ticketPath(ticket.grant) ||
      !ticket.grant.valid ||
      (ticket.grant.isolated && ['x-studio', 'x-studio-target', 'x-project', 'x-project-id', 'x-owner', 'x-source']
        .some(key => key in h)) ||
      ticket.expires <= Date.now() ||
      (ticket.owner === 'studio' && !h.origin) ||
      (ticket.test && (!ticket.test.valid() || 'x-project' in h ||
        'x-owner' in h || 'x-source' in h || 'x-result' in h || 'idempotency-key' in h)) ||
      (ticket.test &&
        ['x-verify-capability', 'x-studio', 'x-studio-target'].some((name) => name in h))
    ) {
      reject();
      return;
    }
    try {
      // 浏览器只交一次性票据，服务端复核领票会话。公共客户端另验同一生效版本的令牌。
      if (ticket.owner === 'studio' ? h.authorization !== undefined : identify(req, false) !== ticket.grant)
        return reject();
    } catch {
      return reject();
    }
    // 先独占这张票，等待模式查询期间的停用或退出也必须阻止升级。
    tickets.delete(digest);
    void checkMode(ticket.grant).then(async () => {
      if (ticket.route?.owner && !(await withConfiguration(() => modelUnchanged(ticket)))) return reject();
      if (!ticket.grant.valid || ticket.expires <= Date.now() ||
          (ticket.test && !ticket.test.valid()) || socket.destroyed) return reject();
      ws.handleUpgrade(req, socket, head, (client) => {
        void context.run({
          grant: ticket.grant,
          disconnected: () => client.readyState !== WebSocket.OPEN,
        }, bridge, client, ticket);
      });
    }).catch(reject);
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
  let call: Awaited<ReturnType<typeof beginCall>> | undefined;
  let rejected = false;
  let explicit = false;
  const cancel = () => stop(t.grant.valid ? undefined : '授权已失效，实时会话已停止', 'CANCELLED');
  function stop(error?: string, code?: string) {
    if (closed) return;
    closed = true;
    timers.dispose();
    t.grant.signal.removeEventListener('abort', cancel);
    t.test?.attempt.signal.removeEventListener('abort', cancel);
    release?.();
    const failure = code ?? (error || !turns ? 'SESSION' : undefined);
    const stage =
      code === 'BUSY' || code === 'CONFIG_CHANGED' || isProjectLimit(code) ? 'selection' :
      code === 'FRAME' ? 'validation' :
      code === 'UPSTREAM_RESPONSE' ? 'result' :
      code?.startsWith('UPSTREAM') || code === 'HANDSHAKE_TIMEOUT' ||
        (code === 'TIMEOUT' && turns?.waitingForReply)
        ? 'upstream' : 'gateway';
    // 会话片段或某一轮完成均不足以证明整个会话正常结束。
    const detail = diagnostic(stage, rejected ? 'rejected' : remote ? 'possible' : 'not_sent');
    if (call) {
      if (
        code &&
        (['UPSTREAM', 'UPSTREAM_CLOSED', 'UPSTREAM_RESPONSE', 'HANDSHAKE_TIMEOUT'].includes(code) ||
          (code === 'TIMEOUT' && turns?.waitingForReply))
      )
        finish?.(code);
      void endCall(t.owner, call.id, {
        metrics: call.progress.meter.finish(),
        units: turns?.units,
        code: failure,
        diagnostic: failure ? detail : undefined,
      }).then(() => t.test?.settle(failure, detail, explicit)).catch(() => {
        t.test?.settle('DISCONNECTED', diagnostic('gateway', detail.upstreamState), false);
        console.error('实时语音调用状态记录失败');
      });
    } else t.test?.settle(failure, detail, false);
    if (error)
      send({ type: 'error', message: error, code: code ?? 'SESSION', requestId: t.request,
        ...(t.details ? { diagnostic: detail } : {}) });
    client.close(error ? 1011 : 1000);
    remote?.terminate();
  }
  const timers = watchLive(() => modelUnchanged(t), stop);
  const reset = timers.reset;
  t.grant.signal.addEventListener('abort', cancel, { once: true });
  t.test?.attempt.signal.addEventListener('abort', cancel, { once: true });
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
        if (type === 'close') explicit = true;
        if (type === 'close') {
          // 主动断开套接字和明确结束会话沿用各自计量规则，只有后者确认本次验证。
          if (turns?.completedAudio) finish?.();
          return stop();
        }
        requireThat(turns, '尚未就绪');
        turns.control(type);
      } else {
        requireThat(turns && Buffer.isBuffer(data), '尚未就绪');
        turns.pcm(data);
      }
    } catch (e) {
      if (e instanceof Fault && e.code === 'CONGESTION') stop('实时音频发送拥塞', 'CONGESTION');
      else stop('请在就绪后按协议发送 0.1 到 60 秒单声道 PCM', 'FRAME');
    }
  });
  try {
    const { c, m, key, credentialVersion } = await resolveModel(
      t.owner === 'studio' ? t.model : undefined,
      'realtime',
    );
    requireThat(
      versionOf(t.route, m, c, credentialVersion) === t.version,
      '模型已变更',
      409,
      'UNAVAILABLE',
    );
    if (closed) return;
    requireThat(!t.binding || currentTarget(t.model, t.binding), '模型已变更', 409, 'UNAVAILABLE');
    release = acquire(c);
    const plan = livePlan(c, m, key, t.voice, t.instructions);
    const url = target(plan.url);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const accept = () =>
      beginCall({
        owner: t.owner,
        request: t.request,
        m,
        c,
        credentialVersion,
        route: t.route,
        source: 'realtime',
        purpose: 'realtime',
        test: t.test?.attempt,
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
    call = await (t.binding ? withConfiguration(accept) : accept());
    const { meter } = call.progress;
    meter.values.inputAudioMs = 0;
    meter.values.outputAudioMs = 0;
    t.test?.attempt.commit();
    if (closed) {
      await endCall(t.owner, call.id, { metrics: meter.finish(), code: 'CANCELLED', diagnostic: diagnostic('gateway', 'not_sent') });
      return;
    }
    finish = t.accept?.({
      operation: 'realtime',
      conditions: {
        mode: t.auto ? 'auto' : 'manual',
        voice: selectVoice(m, t.voice, c.base),
      },
    });
    t.test?.attempt.check();
    call.progress.count('calls');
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
    upstream.on('unexpected-response', (_request, response) => {
      const status = response.statusCode ?? 0;
      rejected = status >= 400 && status < 500 && status !== 408;
      response.destroy();
      stop('无法连接实时模型，请检查地址、凭据和协议', 'UPSTREAM');
    });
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
        const msg = JSON.parse(data.toString());
        for (const e of incoming(plan, msg)) {
          if (!turns && e.type === 'configure') {
            push(plan.setup);
          } else if (!turns && e.type === 'ready') {
            turns = new LiveTurns(
              plan,
              t.auto,
              c.timeout * 1000,
              {
                upstream: push,
                inputBytes: (bytes) => meter.pcm('input', bytes, plan.inputRate),
                beforeTurn: t.test?.start,
                automaticEnd: t.test?.automaticEnd,
                reset,
                notify: (msg) => {
                  if (msg && typeof msg === 'object' && 'type' in msg && msg.type === 'transcript' && 'data' in msg)
                    meter.text(msg.data);
                  t.test?.observe(msg);
                  sendLiveFrame(client, 'client', JSON.stringify(msg));
                },
                play: (data) => {
                  requireThat(typeof data === 'string', '无效音频');
                  const pcm = Buffer.from(data, 'base64');
                  requireThat(!t.test || pcm.toString('base64') === data, '无效音频');
                  requireThat(pcm.length > 0 && pcm.length % 2 === 0, '无效音频');
                  meter.audio();
                  t.test?.play(pcm.length);
                  sendLiveFrame(client, 'client', pcm);
                  meter.pcm('output', pcm.length, plan.outputRate);
                },
              },
            );
            timers.ready();
            send({
              type: 'ready',
              inputRate: plan.inputRate,
              outputRate: plan.outputRate,
            });
          } else {
            if (e.type === 'transcript')
              requireThat(
                typeof e.data === 'string' && (!key || !e.data.includes(key)),
                '回复文字异常',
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
    else if (e instanceof Fault && isProjectLimit(e.code)) stop(e.message + '。请在恢复后重新领票', e.code);
    else if (e instanceof Fault && e.code === 'UNAVAILABLE')
      stop('模型配置已变更，请重新领票', 'CONFIG_CHANGED');
    else stop('无法启动会话，请检查模型配置', 'START_FAILED');
  }
}
