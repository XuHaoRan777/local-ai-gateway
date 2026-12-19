import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { requireThat } from '@gateway/ai-core';
import { capabilitiesList, type Capability } from '@gateway/contracts/catalog.ts';
import { one, hash } from '@api/database/db.ts';

export type GatewayRequest = FastifyRequest & {
  owner: string;
  scopes: readonly Capability[];
  admin: boolean;
};
export const Requires = Reflector.createDecorator<Capability>();

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<GatewayRequest>();
    const path = req.routeOptions.url ?? '';
    if (path === '/health' && req.method === 'GET') return true;
    const admin = path.startsWith('/studio/');
    let owner = 'studio',
      scopes: readonly Capability[] = capabilitiesList;
    if (admin) {
      requireThat(process.env.LOCAL_STUDIO === '1', '未启用本机工作台', 403, 'FORBIDDEN');
      const binary =
        req.method === 'GET' &&
        /^\/studio\/assets\/[\w-]+\/(content|thumb)$/.test(req.url.split('?')[0]);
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

    const needed = this.reflector.getAllAndOverride(Requires, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (needed) requireThat(scopes.includes(needed), '项目令牌缺少此能力的权限', 403, 'SCOPE');
    req.owner = owner;
    req.admin = admin;
    req.scopes = scopes;
    return true;
  }
}
