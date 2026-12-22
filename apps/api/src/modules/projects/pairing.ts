import { createServer } from 'node:net';
import type { AccessAction, StudioAccess } from '@gateway/contracts/projects.ts';
import { hash } from '@api/database/db.ts';
import {
  access,
  allowed,
  authorizedTransaction,
  mode,
  secretValue,
  switchMode,
  unlock,
  withAccessChange,
} from './grants.ts';

// 只在当前容器的 Linux 网络命名空间内监听抽象 Unix socket，不开放 TCP 端口或文件。
const codes = new Map<string, { action: AccessAction; expires: number }>();
export function issue(action: string) {
  allowed(
    mode().valid &&
      (mode().isolated ? action === 'unlock' || action === 'disable' : action === 'enable'),
  );
  const code = secretValue('aigc_');
  const id = hash(code);
  codes.set(id, {
    action: action as AccessAction,
    expires: Date.now() + 300_000,
  });
  setTimeout(() => codes.delete(id), 300_000).unref();
  return code;
}

export function listenForPairing() {
  const server = createServer((client) => {
    client.on('error', () => client.destroy());
    client.setTimeout(3000, () => client.destroy());
    client.once('data', (data) => {
      try {
        client.end(issue(data.toString()));
      } catch {
        client.end();
      }
    });
  });
  server.listen('\0codexu-studio-access');
}

export function redeem(action: AccessAction, code: string): Promise<StudioAccess> {
  return withAccessChange(async () => {
    const grant = access();
    const id = hash(code);
    const pair = codes.get(id);
    allowed(pair && pair.action === action && pair.expires > Date.now());
    allowed(action === 'disable' ? grant !== mode() && grant.isolated : grant === mode());
    codes.delete(id);
    if (action === 'unlock') return unlock();
    const isolated = action === 'enable';
    await authorizedTransaction(
      async (db) => {
        const result = await db.query(
          'update project_access set isolated=$1 where singleton and isolated<>$1',
          [isolated],
        );
        allowed(result.rowCount === 1);
        if (!isolated)
          await db.query('update projects set enabled=false,revision=gen_random_uuid()');
        allowed(pair.expires > Date.now());
      },
      () => {
        codes.clear();
        switchMode(isolated);
      },
    );
    return isolated ? unlock() : { isolated };
  });
}
