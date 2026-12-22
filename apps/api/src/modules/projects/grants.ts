import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { PoolClient } from 'pg';
import limit from 'p-limit';
import { requireThat } from '@gateway/ai-core';
import { hash, one, q, transaction } from '@api/database/db.ts';

export const secretValue = (prefix: string) => prefix + randomBytes(32).toString('base64url');
export function allowed(value: unknown): asserts value {
  requireThat(value, '访问未授权或已失效', 403, 'FORBIDDEN');
}

// 一个网关进程独占数据库执行锁。授权对象即本次生效版本，撤销后永不复用。
export class Grant {
  private readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  constructor(
    readonly owner: string,
    readonly isolated: boolean,
    readonly expires = Infinity,
  ) {
    setMaxListeners(0, this.signal);
  }
  invalidate() {
    this.controller.abort();
  }
  get valid() {
    return ready && !this.signal.aborted && this.expires > Date.now();
  }
}

export type Access = { grant: Grant; committed?: boolean; disconnected?: () => boolean };
export const context = new AsyncLocalStorage<Access>();
export const access = () => {
  const current = context.getStore();
  allowed(current?.grant.valid);
  return current.grant;
};
export const projectOwner = () => {
  const owner = context.getStore()?.grant.owner;
  return owner?.startsWith('project:') ? owner : undefined;
};
export type ProjectRow = {
  id: string;
  name: string;
  revision: string;
  enabled: boolean;
  token_digest: string | null;
};
let ready = false;
let studio = new Grant('studio', false);
let local = new Grant('local', false);
const projects = new Map<string, Grant>();
const sessions = new Map<string, Grant>();
export const mode = () => studio;

export function replaceProject(before: ProjectRow | undefined, row: ProjectRow) {
  const old = before?.token_digest;
  if (old && old === row.token_digest && row.enabled && projects.has(old)) {
    return;
  }
  if (old) {
    projects.get(old)?.invalidate();
    projects.delete(old);
  }
  if (row.enabled && row.token_digest && studio.isolated)
    projects.set(row.token_digest, new Grant('project:' + row.id, true));
}

export function switchMode(isolated: boolean) {
  for (const grant of [studio, local, ...sessions.values(), ...projects.values()])
    grant.invalidate();
  sessions.clear();
  projects.clear();
  studio = new Grant('studio', isolated);
  local = new Grant('local', isolated);
}

export async function checkMode(grant: Grant) {
  const row = await one('select isolated from project_access where singleton');
  allowed(grant.valid && row?.isolated === grant.isolated);
}

export async function loadAccess() {
  const row = await one('select isolated from project_access where singleton');
  allowed(typeof row?.isolated === 'boolean');
  switchMode(row.isolated);
  if (row.isolated) {
    for (const p of await q('select * from projects where enabled and token_digest is not null'))
      replaceProject(undefined, p);
  }
  ready = true;
}

export function unlock() {
  const session = secretValue('aigs_');
  const lifetime = 8 * 3600_000;
  const grant = new Grant('studio', true, Date.now() + lifetime);
  const id = hash(session);
  sessions.set(id, grant);
  const timer = setTimeout(() => grant.invalidate(), lifetime).unref();
  grant.signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer);
      sessions.delete(id);
    },
    { once: true },
  );
  return {
    isolated: true,
    session,
    expiresAt: new Date(grant.expires).toISOString(),
  };
}

function unique(req: IncomingMessage, key: string) {
  const values = req.headersDistinct[key];
  allowed(!values || values.length === 1);
  return values?.[0];
}

export function identify(req: IncomingMessage, admin: boolean, pairing = false) {
  const auth = unique(req, 'authorization');
  const session = unique(req, 'x-studio-session');
  allowed(ready && process.env.LOCAL_STUDIO === '1');
  if (!studio.isolated) {
    allowed(auth === undefined && session === undefined);
    return admin ? studio : local;
  }
  if (admin) {
    allowed(auth === undefined);
    if (pairing && session === undefined) return studio;
    const grant = session && sessions.get(hash(session));
    allowed(grant && grant.valid);
    return grant;
  }
  allowed(session === undefined && auth && /^Bearer aigp_[\w-]{43}$/.test(auth));
  const grant = projects.get(hash(auth.slice(7)));
  allowed(grant?.valid);
  return grant;
}

// 启停与授权状态写入只在提交阶段和业务提交互斥。等待模型锁、慢上传和外呼均不占锁。
const commit = limit(1);
export const withAccessChange = limit(1);
export function authorizedTransaction<T>(
  fn: (db: PoolClient) => Promise<T>,
  publish?: (result: T) => void,
) {
  const grant = access();
  const disconnected = context.getStore()?.disconnected;
  return transaction(fn, (db, result) =>
    commit(async () => {
      allowed(grant.valid);
      // 覆盖等待调用写入、项目行锁和提交队列期间已观察到的断连。
      requireThat(!disconnected?.(), '请求已断开', 499, 'CANCELLED');
      try {
        await db.query('COMMIT');
        if (publish) publish(result);
      } catch (error) {
        // 权限写入的 COMMIT 回执不明时，须重启并从持久状态重新建立授权。
        if (publish) {
          ready = false;
          switchMode(true);
        }
        throw error;
      }
    }),
  );
}

export function logout() {
  return commit(() => {
    const grant = access();
    allowed(grant.isolated && grant !== studio);
    grant.invalidate();
    return { isolated: true };
  });
}
