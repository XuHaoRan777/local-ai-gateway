import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { containsTicket } from '../modules/realtime/tickets.ts';
import { hasLocalCredential } from '@gateway/contracts/credentials.ts';
import { requireThat } from '@gateway/ai-core';
import type { IncomingHttpHeaders } from 'node:http';

export function sameSite(h: IncomingHttpHeaders) {
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h.host ?? '') &&
    (h.origin === undefined || h.origin === 'http://' + h.host) &&
    (h['sec-fetch-site'] === undefined ||
      ['same-origin', 'none'].includes(String(h['sec-fetch-site'])));
}

export function localAccess(h: IncomingHttpHeaders) {
  return process.env.LOCAL_STUDIO === '1' &&
    h.authorization === undefined && h['x-studio-session'] === undefined;
}

function allowed(value: unknown): asserts value {
  requireThat(value, '本机访问受限', 403, 'FORBIDDEN');
}

export type GatewayRequest = FastifyRequest & {
  owner: 'studio' | 'local';
  admin: boolean;
};

export function wantsVerification(req: GatewayRequest) {
  const value = req.headers['x-verify-capability'];
  if (req.admin || value === undefined) return false;
  requireThat(value === '1', 'X-Verify-Capability 只能提供一次，值为 1');
  return true;
}

const credentialField = /^(?:authorization|(?:project[_-]?)?token|(?:x[_-]?)?(?:studio[_-]?)?session|code)$/i;

export function checkFormIdentity(name: string, value: unknown) {
  allowed(!credentialField.test(name));
  rejectCredential(name);
  rejectCredential(JSON.stringify(value ?? ''));
}

// 读正文前校验本机部署和入口，归属只取自匹配到的路由。
export function authorize(req: GatewayRequest) {
  const path = req.routeOptions.url ?? '';
  const admin = path.startsWith('/studio/');
  if (!admin && !path.startsWith('/v1/')) return;
  allowed(localAccess(req.headers));
  if (admin) {
    const binary =
      req.method === 'GET' &&
      /^\/studio\/assets\/[\w-]+\/(content|thumb)$/.test(req.url.split('?')[0]);
    allowed(
      (req.headers['x-studio'] === '1' || binary) &&
        req.headers['sec-fetch-site'] === 'same-origin',
    );
  }
  allowed(!Object.keys(req.query ?? {}).some((k) => credentialField.test(k)));
  rejectCredential(JSON.stringify(req.query ?? {}));
  rejectCredential(req.url);
  rejectCredential(String(req.headers['idempotency-key'] ?? ''));
  req.owner = admin ? 'studio' : 'local';
  req.admin = admin;
}

// 避免把本机身份误贴到业务参数、上游配置或提示词。
export function rejectCredential(value: string) {
  allowed(!hasLocalCredential(value) && !containsTicket(value));
}

@Injectable()
export class AccessGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<GatewayRequest>();
    if (req.routeOptions.url === '/health' && req.method === 'GET') return true;
    allowed(localAccess(req.headers) && (req.owner === 'studio' || req.owner === 'local'));
    if (req.body && !req.isMultipart()) {
      if (typeof req.body === 'object' && !Array.isArray(req.body)) {
        allowed(!Object.keys(req.body).some((key) => credentialField.test(key)));
      }
      rejectCredential(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
    }
    return true;
  }
}
