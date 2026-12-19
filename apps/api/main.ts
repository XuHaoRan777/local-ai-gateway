import { report, saveRate, saveBudget, reconcile, ownUsage, adjustments } from './reports.ts';
import 'reflect-metadata';
import {
  capabilitiesList,
  describe,
  kindOf,
  type Capability,
} from '../../packages/contracts/catalog.ts';
import { chat, speech } from './modalities.ts';
import { issueTicket, attachLive } from './live.ts';
import {
  All,
  Controller,
  Module,
  Req,
  Res,
  Catch,
  HttpException,
  type ExceptionFilter,
  type ArgumentsHost,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import multipart from '@fastify/multipart';
import serve from '@fastify/static';
import type { FastifyRequest, FastifyReply } from 'fastify';
import { checkConnection } from './http.ts';
import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Fault, requireThat } from '../../packages/image-core/index.ts';
import { capabilities, isImage } from '../../packages/contracts/index.ts';
import { init, one, q, hash } from './db.ts';
import { create, projection, worker } from './jobs.ts';
import { collect, findFile, prepare, removeResult, save } from './storage.ts';
import { assist, drop, preview, saveConnection, saveModel, settings, token } from './settings.ts';

@Catch()
class Errors implements ExceptionFilter {
  catch(e: any, host: ArgumentsHost) {
    const ctx = host.switchToHttp(),
      reply = ctx.getResponse<FastifyReply>();
    let err: Fault;
    if (e instanceof Fault) err = e;
    else if (e instanceof z.ZodError)
      err = new Fault(
        '参数格式错误，请检查 ' +
          e.issues
            .slice(0, 3)
            .map((x) => String(x.path[0] ?? '请求体'))
            .join('、'),
      );
    else if (e.code === '23505') err = new Fault('模型别名已存在', 409, 'CONFLICT');
    else if (e.code === '23503') err = new Fault('请检查关联的连接和模型，先解除引用', 409, 'IN_USE');
    else if (e.code === 'ENOSPC') err = new Fault('磁盘空间不足', 507, 'DISK_FULL');
    else if (e.statusCode === 413 || e.code === 'FST_REQ_FILE_TOO_LARGE')
      err = new Fault('文件或请求过大', 413, 'TOO_LARGE');
    else if (e instanceof HttpException) err = new Fault('路径或请求格式错误', e.getStatus(), 'REQUEST');
    else err = new Fault('服务异常，请检查数据库和磁盘', 500, 'INTERNAL');
    reply.status(err.status).send({
      code: err.code,
      message: err.message,
      retryable: err.retryable,
      requestId: ctx.getRequest().id,
    });
  }
}
@Controller()
class Gateway {
  @All(['health', 'v1/*', 'studio/*'])
  async route(@Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    const path = req.url.split('?')[0],
      method = req.method,
      b = req.body,
      admin = path.startsWith('/studio/');
    const uri = path.replace(/^\/(studio|v1)/, ''),
      r = method + ' ' + uri;
    const send = (x: any, status = 200) => reply.status(status).send(x);
    if (r === 'GET /health' && path === '/health') return send(await one('select true as ok'));
    let owner = 'studio',
      scopes: readonly Capability[] = capabilitiesList;
    if (admin) {
      requireThat(process.env.LOCAL_STUDIO === '1', '未启用本机工作台', 403, 'FORBIDDEN');
      const binary = method === 'GET' && /^\/assets\/[\w-]+\/(content|thumb)$/.test(uri);
      requireThat(
        (req.headers['x-studio'] === '1' || binary) && req.headers['sec-fetch-site'] === 'same-origin',
        '仅允许本机工作台',
        403,
        'FORBIDDEN',
      );
      requireThat(!req.headers.authorization, '项目令牌不具备管理权限', 403, 'FORBIDDEN');
    } else {
      const auth = req.headers.authorization;
      const t =
        auth?.startsWith('Bearer ') &&
        (await one('select id,scopes from tokens where digest=$1 and enabled', [hash(auth.slice(7))]));
      requireThat(t?.id, '项目令牌无效或已停用', 401, 'UNAUTHORIZED');
      owner = t.id;
      scopes = t.scopes;
    }
    const [, group, id, action] = uri.split('/');
    if (r === 'GET /models') {
      const models = (
        await q(
          "select m.cfg from models m join connections c on c.id=m.cid where (m.cfg->>'enabled')::boolean and (c.cfg->>'enabled')::boolean order by m.alias",
        )
      )
        .map((x) => x.cfg)
        .filter((m) => scopes.includes(kindOf(m)));
      const catalog = models.map(describe);
      return send({
        catalog,
        models: models.filter(isImage).map(capabilities),
        ...(admin
          ? {
              helpers: models
                .filter((x) => kindOf(x) === 'text')
                .map(({ name, alias, vision, primary }) => ({ name, alias, vision, primary })),
            }
          : {}),
      });
    }
    if (!admin && r === 'GET /usage') return send(await ownUsage(owner));
    const needed: Capability =
      r === 'POST /chat/completions'
        ? 'text'
        : r === 'POST /audio/speech'
          ? 'speech'
          : r === 'POST /realtime/sessions'
            ? 'realtime'
            : 'image';
    requireThat(scopes.includes(needed), '项目令牌缺少此能力的权限', 403, 'SCOPE');
    if (needed === 'text') return send(await chat(owner, req.id, b));
    if (needed === 'speech') {
      const audio = await speech(owner, req.id, b);
      return reply.type(audio.mime).send(audio.bytes);
    }
    if (needed === 'realtime') return send(await issueTicket(owner, req.id, b), 201);
    if (r === 'POST /assets') {
      requireThat(req.isMultipart(), '请使用 multipart 上传');
      const f = await req.file();
      requireThat(f, '请选择图片');
      const data = await f.toBuffer();
      requireThat(!f.file.truncated, '图片超过 12 MB', 413);
      return send(await save(data, owner), 201);
    }
    if (r === 'POST /images/generations')
      return send(await create(owner, b, req.id, req.headers['idempotency-key'] as string), 202);
    if (method === 'GET' && group === 'jobs' && id) {
      const job = await one('select ' + projection + ' from jobs where id=$1 and owner=$2', [
        z.uuid().parse(id),
        owner,
      ]);
      requireThat(job, '任务不存在', 404, 'NOT_FOUND');
      return send(job);
    }
    if (method === 'GET' && group === 'assets' && (action === 'content' || action === 'thumb')) {
      const f = await findFile(z.uuid().parse(id), owner, action === 'thumb');
      if ((req.query as any).download)
        reply.header(
          'Content-Disposition',
          'attachment; filename="' + id + '.' + f.mime.split('/')[1] + '"',
        );
      return reply.type(f.mime).send(createReadStream(f.path));
    }
    if (admin) {
      if (r === 'GET /jobs')
        return send(
          await q(
            'select ' +
              projection +
              " from jobs where owner='studio' and (status<>'succeeded' or cardinality(results)>0) order by created desc limit 100 offset $1",
            [
              z.coerce
                .number()
                .int()
                .min(0)
                .parse((req.query as any).offset ?? 0),
            ],
          ),
        );
      if (r === 'POST /connect') {
        const c = await one('select cfg from connections where id=$1', [z.uuid().parse((b as any)?.id)]);
        requireThat(c, '找不到连接', 404);
        return send(await checkConnection(c.cfg.base));
      }
      if (r === 'GET /billing') return send(await report(req.query));
      if (r === 'GET /billing/adjustments') return send(await adjustments(req.query));
      if (r === 'PUT /billing/price') return send(await saveRate(b));
      if (r === 'PUT /billing/budget') return send(await saveBudget(b));
      if (r === 'PUT /billing/cost') return send(await reconcile(b));
      if (r === 'GET /settings') return send(await settings());
      if (r === 'POST /connections') return send(await saveConnection(b));
      if (r === 'POST /models' || r === 'PUT /models') return send(await saveModel(b, method === 'PUT'));
      if (r === 'POST /preview') return send(await preview(b));
      if (r === 'POST /assist') return send(await assist(req.id, b));
      if (r === 'POST /tokens') return send(await token(b));
      if (method === 'DELETE' && id)
        return send(await (group === 'assets' ? removeResult(z.uuid().parse(id)) : drop(group, id)));
    }
    throw new Fault('接口不存在', 404, 'NOT_FOUND');
  }
}
@Module({ controllers: [Gateway] })
class App {}
async function main() {
  await init();
  await prepare();
  const adapter = new FastifyAdapter({
    bodyLimit: 24500000,
    genReqId: () => randomUUID(),
    logger: false,
  });
  const app = await NestFactory.create<NestFastifyApplication>(App, adapter, {
    logger: ['error', 'warn'],
  });
  app.useGlobalFilters(new Errors());
  adapter.getInstance().addHook('onRequest', async (req, reply) => {
    reply
      .header('X-Request-Id', req.id)
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; media-src 'self' blob:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      );
    const h = req.headers;
    if (
      !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h.host ?? '') ||
      (h.origin && h.origin !== 'http://' + h.host) ||
      h['sec-fetch-site'] === 'cross-site'
    )
      return reply
        .code(403)
        .send({ code: 'FORBIDDEN', message: '来源受限', requestId: req.id, retryable: false });
  });
  await app.register(multipart as any, { limits: { fileSize: 12582912, files: 1, parts: 3 } });
  await app.register(serve as any, {
    root: resolve('apps/web/dist'),
    wildcard: false,
    index: 'index.html',
  });
  attachLive(app.getHttpServer());
  await app.listen(8080, '0.0.0.0');
  worker();
  setInterval(() => void collect().catch(() => console.error('临时素材清理失败')), 3600000);
  console.log('Studio listening on 8080');
}
main().catch((e) => {
  console.error(e instanceof Fault ? e.message : '启动失败，请检查数据库、卷和目录权限');
  process.exit(1);
});
