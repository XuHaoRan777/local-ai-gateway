import 'reflect-metadata';
import { uploadBytes } from '@gateway/contracts/operations.ts';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import multipart from '@fastify/multipart';
import serve from '@fastify/static';
import { Readable } from 'node:stream';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Fault } from '@gateway/ai-core';
import { AppModule } from './app.module.ts';
import { Errors } from './common/errors.filter.ts';
import { describeFailure, diagnostic, isCall } from './common/diagnostic.ts';
import { authorize, type GatewayRequest } from './common/access.guard.ts';
import { context, loadAccess } from './modules/projects/grants.ts';
import { listenForPairing } from './modules/projects/pairing.ts';
import { init } from './database/db.ts';
import { attachLive } from './modules/realtime/live.ts';
import { worker } from './modules/images/jobs.ts';
import { collect, prepare } from './modules/images/storage.ts';

async function main() {
  await init();
  await loadAccess();
  listenForPairing();
  await prepare();
  const adapter = new FastifyAdapter({
    bodyLimit: 24500000,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    logger: false,
  });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    logger: ['error', 'warn'],
  });
  app.useGlobalFilters(new Errors());
  const server = adapter.getInstance();
  server.addHook('onRequest', async (req, reply) => {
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
      (h.origin !== undefined && h.origin !== 'http://' + h.host) ||
      (h['sec-fetch-site'] !== undefined &&
        !['same-origin', 'none'].includes(String(h['sec-fetch-site'])))
    ) {
      if (isCall(req)) describeFailure(reply, diagnostic('validation', 'not_sent'));
      return reply.code(403).send({
        code: 'FORBIDDEN',
        message: '来源受限',
        requestId: req.id,
        retryable: false,
      });
    }
    try {
      await authorize(req as unknown as GatewayRequest);
    } catch {
      if (isCall(req)) describeFailure(reply, diagnostic('validation', 'not_sent'));
      return reply.code(403).send({
        code: 'FORBIDDEN',
        message: '访问未授权或已失效',
        requestId: req.id,
        retryable: false,
      });
    }
  });
  server.addHook('preHandler', (req, _reply, done) => {
    const identity = (req as unknown as GatewayRequest).access;
    if (identity) context.run(identity, done);
    else done();
  });
  server.addHook('onSend', async (req, reply, payload) => {
    const identity = (req as unknown as GatewayRequest).access;
    if (
      identity &&
      !identity.committed &&
      !identity.grant.valid &&
      req.routeOptions.url !== '/studio/access' &&
      reply.statusCode !== 403
    ) {
      if (payload instanceof Readable) payload.destroy();
      for (const header of [
        'content-disposition',
        'content-length',
        'x-original-request-id',
        'x-failure-stage',
        'x-upstream-state',
        'x-retryable',
        'x-duplicate-charge-risk',
      ])
        reply.removeHeader(header);
      reply.code(403).type('application/json');
      if (isCall(req)) describeFailure(reply, diagnostic('validation', 'not_sent'));
      return JSON.stringify({
        code: 'FORBIDDEN',
        message: '访问已失效',
        requestId: req.id,
        retryable: false,
      });
    }
    return payload;
  });
  await app.register(multipart as any, {
    limits: { fileSize: uploadBytes, files: 1, parts: 3 },
  });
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
