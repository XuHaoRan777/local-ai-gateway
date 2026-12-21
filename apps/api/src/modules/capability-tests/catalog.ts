import { randomUUID } from 'node:crypto';
import { requireThat } from '@gateway/ai-core';
import { purposeOf } from '@gateway/contracts/catalog.ts';
import { baseOf, defaultKinds, purposes, type Purpose } from '@gateway/contracts/purposes.ts';
import {
  checks,
  type Check,
  type TestCatalog,
  type TestCase,
  type Selection,
} from '@gateway/contracts/capability-tests.ts';
import { testOnly } from '@api/common/http.ts';
import { hash } from '@api/database/db.ts';
import { catalogRows, settingsRows } from '../models/purpose-settings.ts';
import { PurposeViews, selectedRows } from '../models/purpose-catalog.ts';
import { readBindings } from '../models/purpose-routing.ts';
import { generation, isCurrent, latest } from '../models/test-history.ts';
import { describeSample, fixtures } from './samples.ts';

export type Choice = {
  caseId: Check;
  purpose: Purpose;
  selection: Selection;
  alias: string;
  version: string;
  conditions: string;
  targetRef: string;
};
const unadapted = new Set<Check>(['segmentation', 'mask', 'alignment']);
export const source = testOnly ? 'mock' : 'upstream';
const supportedCases = Object.keys(checks) as Check[];

// 只在配置锁内生成。确认引用与每项的模式、模型、用途和有效配置代号共同绑定。
export async function catalog(confirmationRef: string = randomUUID()) {
  const [settings, bindings, data] = await Promise.all([
    settingsRows(),
    readBindings(),
    fixtures(),
  ]);
  const rows = catalogRows(settings);
  const cases: TestCase[] = [];
  const choices = new Map<string, Choice>();
  const add = (views: PurposeViews, purpose: Purpose, selection: Selection) => {
    const entry = views.entry(purpose);
    const selected = selectedRows(views.rows, views.bindings, purpose);
    const alias = selected.length === 1 ? selected[0].cfg.alias : '';
    const row = settings.find((s) => s.model.alias === alias);
    for (const caseId of supportedCases) {
      if (checks[caseId][0] !== purpose) continue;
      const group = { alias, caseId, purpose, selection };
      const item: TestCase = {
        ...group,
        upstream: row?.model.upstream ?? '',
        source: selection === 'model' ? 'model' : entry.source,
        destination: row ? new URL(row.endpoint.base).origin : '',
        sample: { text: '' },
        conditions: '',
        estimatedCalls: '不可发送',
        notice: '',
        latest: [],
        status: 'blocked',
        reason: unadapted.has(caseId) ? 'unadapted' : entry.reason,
      };
      cases.push(item);
      if (!row || entry.status !== 'callable' || unadapted.has(caseId)) continue;
      try {
        Object.assign(item, describeSample(caseId, row.model, row.endpoint, data));
      } catch {
        item.reason = 'unsupported';
        continue;
      }
      const version = generation(group);
      const targetRef = hash(JSON.stringify([confirmationRef, group, version, item.conditions]));
      const recording = purpose.startsWith('transcription');
      item.targetRef = targetRef;
      item.status = recording ? 'recording' : 'ready';
      if (recording) item.reason = 'sample';
      item.latest = recording
        ? ['wav', 'mp3'].map((format) =>
            latest(group, item.conditions + ' · ' + format.toUpperCase(), format),
          )
        : [latest(group, item.conditions)];
      choices.set(targetRef, { ...group, version, targetRef, conditions: item.conditions });
    }
  };
  const defaults = new PurposeViews(rows, bindings);
  for (const purpose of purposes) add(defaults, purpose, 'purpose');
  for (const row of rows) {
    const cfg = { ...row.cfg, primary: true, editPrimary: true };
    const direct = new PurposeViews([{ ...row, cfg }], new Map());
    for (const p of purposes)
      if (defaultKinds[baseOf(p)] === purposeOf(cfg)) add(direct, p, 'model');
  }
  const preview: TestCatalog = { confirmationRef, cases, source };
  return { preview, choices };
}
export function checkChoice(t: Choice) {
  requireThat(isCurrent(t), '目标或用途已变化，请刷新后重新确认', 409, 'UNAVAILABLE');
}
