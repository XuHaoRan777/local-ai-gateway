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
