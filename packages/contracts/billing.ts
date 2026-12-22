import type { Capability } from './catalog.ts';
import type { CallDiagnostic } from './diagnostic.ts';

export type Units = Partial<Record<'input' | 'output' | 'total', number>>;

export type Totals = {
  calls: number;
  success: number;
  failed: number;
  active: number;
  blocked: number;
  reported: number;
  inputTokens: string | null;
  outputTokens: string | null;
  tokens: string | null;
};

export type Call = {
  id: string;
  request: string;
  job: string | null;
  vendor: string;
  connection: string;
  alias: string;
  upstream: string;
  kind: Capability;
  source: string;
  started: string;
  ended: string | null;
  status: 'active' | 'succeeded' | 'failed' | 'blocked' | 'interrupted';
  code: string | null;
  diagnostic: CallDiagnostic | null;
  units: Units;
};

export type Report = {
  current: string;
  month: string;
  totals: Totals;
  groups: (Totals & { key: string; label: string })[];
  logs: Call[];
  vendors: string[];
  aliases: string[];
};

export const resourceKeys = [
  'upstreamCalls', 'polls', 'downloads', 'inputImages', 'outputImages', 'inputAudioMs', 'outputAudioMs',
] as const;
export const latencyKeys = [
  'totalMs', 'queueMs', 'firstTextMs', 'firstAudioMs', 'imageGenerationMs',
] as const;
export type Metric = (typeof resourceKeys)[number] | (typeof latencyKeys)[number];
export type UsagePurpose = import('./purposes.ts').Purpose | 'assistant' | 'voice_design';
export type Measurements = Partial<Record<Exclude<Metric, 'totalMs'>, number>>;
export type MetricTotals = Totals & {
  inputReported: number;
  outputReported: number;
  successRate: number | null;
  failures: Record<string, number>;
  blocks: Record<string, number>;
  metrics: Record<Metric, { value: number | null; samples: number }>;
};
export type MetricCall = Call & {
  space: 'project' | 'studio' | 'local' | 'legacy';
  projectId: string | null;
  projectName: string | null;
  purpose: UsagePurpose | 'unknown';
  metrics: Record<Metric, number | null>;
};
export type GroupChoice = { key: string; label: string };
export type MetricReport = Omit<Report, 'totals' | 'groups' | 'logs'> & {
  totals: MetricTotals;
  groups: (MetricTotals & GroupChoice)[];
  logs: MetricCall[];
  projects: GroupChoice[];
  purposes: MetricCall['purpose'][];
};
