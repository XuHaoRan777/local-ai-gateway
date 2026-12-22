import assert from 'node:assert/strict';
import type { CallDiagnostic } from '../../packages/contracts/diagnostic.ts';
import { api, matches } from '../unit/public-contract.ts';

export function expected(
  stage: CallDiagnostic['stage'], upstreamState: CallDiagnostic['upstreamState'], retryable = false,
) {
  return { stage, upstreamState, retryable, duplicateChargeRisk: upstreamState !== 'not_sent' };
}

export function details(h: Headers) {
  const boolean = (name: string) => {
    const value = h.get(name);
    assert(value === 'true' || value === 'false', name);
    return value === 'true';
  };
  const data = {
    stage: h.get('x-failure-stage'),
    upstreamState: h.get('x-upstream-state'),
    retryable: boolean('x-retryable'),
    duplicateChargeRisk: boolean('x-duplicate-charge-risk'),
  };
  assert(matches(api.components.schemas.CallDiagnostic, data));
  return data;
}

export function noDetails(h: Headers) {
  for (const name of ['x-failure-stage', 'x-upstream-state', 'x-retryable', 'x-duplicate-charge-risk'])
    assert.equal(h.get(name), null, name);
}

export async function logFor(id: string) {
  const res = await fetch('http://127.0.0.1:18787/studio/billing?id=' + id, {
    headers: { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1', Connection: 'close' },
  });
  assert.equal(res.status, 200);
  const { logs } = await res.json();
  assert.equal(logs.length, 1, id);
  const [row] = logs;
  assert([row.id, row.request, row.job].includes(id));
  assert(!('owner' in row || 'project' in row));
  if (row.diagnostic !== null) assert(matches(api.components.schemas.CallDiagnostic, row.diagnostic));
  return row;
}

export async function metricFor(id: string) {
  const res = await fetch('http://127.0.0.1:18787/studio/billing?view=metrics&id=' + id, {
    headers: { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1', Connection: 'close' },
  });
  assert.equal(res.status, 200);
  const report: import('../../packages/contracts/billing.ts').MetricReport = await res.json();
  assert.equal(report.logs.length, 1, id);
  const [row] = report.logs;
  assert([row.id, row.request, row.job].includes(id));
  assert(!('owner' in row || 'project' in row));
  return row;
}
