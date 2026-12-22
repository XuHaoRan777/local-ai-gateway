import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { hasLocalCredential } from '@gateway/contracts/projects.ts';
import { requireThat } from '@gateway/ai-core';
import { allowed, checkMode, identify, type Access } from '../modules/projects/grants.ts';
import { isCall } from './diagnostic.ts';

export type GatewayRequest = FastifyRequest & {
  owner: string;
  admin: boolean;
  access: Access;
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

// Fastify 读正文之前固定入口和授权版本。损坏的 JSON、慢上传也不能绕过身份校验。
export async function authorize(req: GatewayRequest) {
  const path = req.routeOptions.url ?? '';
  if (!path.startsWith('/studio/') && !path.startsWith('/v1/')) return;
  const admin = path.startsWith('/studio/');
  const pairing = path === '/studio/access' && (req.method === 'GET' || req.method === 'POST');
  const grant = identify(req.raw, admin, pairing);
  if (admin) {
    const binary =
      req.method === 'GET' &&
      /^\/studio\/assets\/[\w-]+\/(content|thumb)$/.test(req.url.split('?')[0]);
    allowed(
      (req.headers['x-studio'] === '1' || binary) &&
        req.headers['sec-fetch-site'] === 'same-origin',
    );
  }
  if (grant.isolated && !admin) {
    allowed(
      !['x-studio', 'x-studio-target', 'x-owner', 'x-project', 'x-project-id', 'x-source'].some(
        (name) => name in req.headers,
      ),
    );
  }
  allowed(!Object.keys(req.query ?? {}).some((k) => credentialField.test(k)));
  rejectCredential(JSON.stringify(req.query ?? {}));
  if (path === '/studio/access') allowed(!req.url.includes('?'));
  await checkMode(grant);
  req.access = { grant };
  if (grant.isolated && !admin && isCall(req)) {
    const socket = req.raw.socket;
    req.access.disconnected = () => socket.destroyed;
  }
  req.owner = grant.owner;
  req.admin = admin;
}

// 避免把本机身份误贴到业务参数、上游配置或提示词。
export function rejectCredential(value: string) {
  allowed(!hasLocalCredential(value));
}

@Injectable()
export class AccessGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<GatewayRequest>();
    if (req.routeOptions.url === '/health' && req.method === 'GET') return true;
    allowed(req.access?.grant.valid);
    if (req.routeOptions.url !== '/studio/access') {
      rejectCredential(req.url);
      rejectCredential(String(req.headers['idempotency-key'] ?? ''));
      if (req.body && !req.isMultipart()) {
        if (typeof req.body === 'object' && !Array.isArray(req.body)) {
          allowed(!Object.keys(req.body).some((key) => credentialField.test(key)));
        }
        rejectCredential(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
      }
    }
    return true;
  }
}
