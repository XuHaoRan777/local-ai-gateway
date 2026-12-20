import limit from 'p-limit';
import type {
  OperationEntry,
  VerificationEntry,
  VerificationSample,
} from '@gateway/contracts/operations.ts';
import { testOnly } from '@api/common/http.ts';

// 配置提交和失效一起对验证视图及选模可见。锁不跨上游请求、轮询或会话。
export const withConfiguration = limit(1);
type Result = { order: number; entry: VerificationEntry };
type Groups = Map<string, Result | undefined>;
const scopes = new Map<string, Groups>();
const scopeKey = (alias: string, edit: boolean) => (edit ? 'edit:' : 'primary:') + alias;
const group = (op: string, format?: string | null) => op + ':' + (format ?? '');
let sequence = 0;

export function forget(alias: string) {
  for (const edit of [true, false]) {
    const key = scopeKey(alias, edit);
    scopes.get(key)?.clear();
    scopes.delete(key);
  }
}

export function invalidate(alias: string, role?: 'primary' | 'editPrimary') {
  for (const edit of [true, false]) {
    if (role && edit !== (role === 'editPrimary')) continue;
    const key = scopeKey(alias, edit);
    const previous = scopes.get(key);
    // 只保留有过结论的组名。旧请求即使在配置改回之后才完成，也只持有旧 Map。
    if (!previous) continue;
    scopes.set(key, new Map(Array.from(previous.keys(), (id) => [id, undefined])));
    previous.clear();
  }
}

// 选模时绑定配置，受理后分配顺序，确定终态才覆盖结果。无结论无需占位。
export function capture(alias: string, edit = false) {
  const key = scopeKey(alias, edit);
  const groups = scopes.get(key) ?? new Map<string, Result | undefined>();
  scopes.set(key, groups);
  return (sample: VerificationSample, cancelled?: () => boolean) => {
    const order = ++sequence;
    const id = group(
      sample.operation,
      'format' in sample.conditions ? sample.conditions.format : null,
    );
    return (code?: string) => {
      if (cancelled?.() || scopes.get(key) !== groups || (groups.get(id)?.order ?? 0) >= order)
        return;
      const entry: VerificationEntry = {
        ...sample,
        source: testOnly ? 'mock' : 'upstream',
        checkedAt: new Date().toISOString(),
        ...(code ? ({ status: 'failed', code } as const) : ({ status: 'verified' } as const)),
      };
      groups.set(id, { order, entry });
    };
  };
}

export function verification(operations: OperationEntry[]) {
  const entries: VerificationEntry[] = [];
  for (const op of operations) {
    if (op.status !== 'callable') continue;
    const { operation, alias } = op;
    const groups = scopes.get(scopeKey(alias, operation === 'image_edit'));
    const add = (empty: Extract<VerificationEntry, { status: 'unverified' | 'stale' }>) => {
      const id = group(operation, 'format' in empty.conditions ? empty.conditions.format : null);
      entries.push(
        groups?.get(id)?.entry ?? {
          ...empty,
          status: groups?.has(id) ? 'stale' : 'unverified',
        },
      );
    };
    if (operation === 'speech' || operation === 'speech_stream') {
      for (const { format } of op.limits.formats) {
        if (operation === 'speech')
          add({ operation, status: 'unverified', conditions: { format } });
        else if (format !== 'wav') add({ operation, status: 'unverified', conditions: { format } });
      }
    } else if (operation === 'transcription') {
      for (const format of op.limits.formats)
        add({ operation, status: 'unverified', conditions: { format } });
    } else add({ operation, status: 'unverified', conditions: {} });
  }
  return entries;
}
