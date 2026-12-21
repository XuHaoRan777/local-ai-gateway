import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { requireThat } from '@gateway/ai-core';

export type GatewayRequest = FastifyRequest & {
  owner: 'studio' | 'local';
  admin: boolean;
};

// 只由支持验证的公共调用入口读取。Node 会将重复的自定义请求头合并为逗号分隔值。
export function wantsVerification(req: GatewayRequest) {
  const value = req.headers['x-verify-capability'];
  if (req.owner !== 'local' || value === undefined) return false;
  requireThat(value === '1', 'X-Verify-Capability 只能提供一次，值为 1');
  return true;
}

@Injectable()
export class AccessGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<GatewayRequest>();
    const path = req.routeOptions.url ?? '';
    if (path === '/health' && req.method === 'GET') return true;
    requireThat(process.env.LOCAL_STUDIO === '1', '未启用本机服务', 403, 'FORBIDDEN');
    // 防止旧客户端误将独立数据写入本机共享空间。
    requireThat(
      req.headers.authorization === undefined,
      '本机调用请移除 Authorization 请求头',
      403,
      'FORBIDDEN',
    );
    const admin = path.startsWith('/studio/');
    if (admin) {
      const binary =
        req.method === 'GET' &&
        /^\/studio\/assets\/[\w-]+\/(content|thumb)$/.test(req.url.split('?')[0]);
      requireThat(
        (req.headers['x-studio'] === '1' || binary) && req.headers['sec-fetch-site'] === 'same-origin',
        '仅允许本机工作台',
        403,
        'FORBIDDEN',
      );
    }
    req.owner = admin ? 'studio' : 'local';
    req.admin = admin;
    return true;
  }
}
