import { randomUUID } from 'node:crypto';
import type { Check, Selection, TestSummary } from '@gateway/contracts/capability-tests.ts';
import { baseOf, isSpecial, type Purpose } from '@gateway/contracts/purposes.ts';
import type { Bindings } from './purpose-routing.ts';

// 配置与结果共用同一代。仅保留最近有结论的脱敏指标，清单和票据只持有旧代号。
type Target = { alias: string; purpose: Purpose; selection: Selection };
const keyOf = (t: Target) => [t.selection, t.purpose, t.alias].join(':');
const versions = new Map<string, Target & { id: string }>();
const samples = new Map<string, { key: string; order: number; entry?: TestSummary }>();
let sequence = 0;
export function generation(t: Target) {
  const key = keyOf(t);
  let value = versions.get(key);
  if (!value) {
    value = { alias: t.alias, purpose: t.purpose, selection: t.selection, id: randomUUID() };
    versions.set(key, value);
  }
  return value.id;
}
export function isCurrent(t: Target & { version: string }) {
  return versions.get(keyOf(t))?.id === t.version;
}
export function expireTests(
  alias: string,
  role?: 'primary' | 'editPrimary' | Purpose,
  bindings?: Bindings,
  deleted = false,
) {
  for (const [key, t] of versions) {
    if (t.alias !== alias) continue;
    if (role) {
      if (t.selection === 'model') continue;
      const inherited = isSpecial(t.purpose) && !bindings?.has(t.purpose);
      if (
        role !== t.purpose &&
        !(role === 'editPrimary' && t.purpose === 'image_edit') &&
        !(
          role === 'primary' &&
          baseOf(t.purpose) !== 'image_edit' &&
          (!isSpecial(t.purpose) || inherited)
        )
      )
        continue;
    }
    if (deleted) versions.delete(key);
    else t.id = randomUUID();
    for (const [id, value] of samples) {
      if (value.key !== key) continue;
      if (deleted) samples.delete(id);
      else delete value.entry;
    }
  }
}
type Group = Target & { caseId: Check };
const sampleKey = (t: Group, format = '') => [keyOf(t), t.caseId, format].join(':');
export function latest(t: Group, conditions: string, format?: string) {
  const found = samples.get(sampleKey(t, format));
  return (
    found?.entry ?? { status: found ? ('stale' as const) : ('unverified' as const), conditions }
  );
}
export function acceptSample(t: Group & { version: string }, format?: string) {
  const order = ++sequence;
  const id = sampleKey(t, format);
  return (entry: TestSummary) => {
    if (!isCurrent(t) || (samples.get(id)?.order ?? 0) >= order) return;
    if (entry.status !== 'passed' && entry.status !== 'failed') return;
    samples.delete(id);
    if (samples.size >= 1024) samples.delete(samples.keys().next().value!);
    samples.set(id, { key: keyOf(t), order, entry: { ...entry } });
  };
}
