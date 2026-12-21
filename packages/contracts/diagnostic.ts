const stages = ['validation', 'selection', 'upstream', 'polling', 'result', 'gateway'] as const;
const states = ['not_sent', 'possible', 'rejected', 'received'] as const;

export type CallDiagnostic = {
  stage: (typeof stages)[number];
  upstreamState: (typeof states)[number];
  retryable: boolean;
  duplicateChargeRisk: boolean;
};

// 仅接受完整且自洽的四项证据。缺项、额外字段或矛盾标记都不能证明重试安全。
export function isDiagnostic(value: unknown): value is CallDiagnostic {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { stage, upstreamState, retryable, duplicateChargeRisk } = value as CallDiagnostic;
  return (
    Object.keys(value).length === 4 &&
    stages.includes(stage) &&
    states.includes(upstreamState) &&
    typeof retryable === 'boolean' &&
    duplicateChargeRisk === (upstreamState !== 'not_sent') &&
    (!retryable || upstreamState === 'not_sent') &&
    (stage !== 'result' || upstreamState !== 'not_sent') &&
    (stage !== 'polling' || upstreamState === 'possible' || upstreamState === 'received') &&
    (upstreamState !== 'rejected' || stage === 'upstream' || stage === 'gateway')
  );
}
