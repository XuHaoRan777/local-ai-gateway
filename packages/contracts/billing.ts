import type { Capability } from './catalog.ts';
export type Rate =
  | { unit: 'request' | 'image' | 'characters' | 'minute'; price: string }
  | { unit: 'tokens'; input: string; output: string; ceiling: number }
  | { unit: 'total'; price: string; ceiling: number };
export const unitNames = {
  request: '每次调用',
  image: '每张图片',
  characters: '每万字符',
  minute: '每分钟',
  tokens: '每百万 Token · 输入 / 输出',
  total: '每百万 Token · 合计',
};
export const options: Record<Capability, Rate['unit'][]> = {
  image: ['image', 'tokens', 'total', 'request'],
  text: ['tokens', 'total', 'request'],
  speech: ['characters', 'request'],
  realtime: ['minute', 'request'],
};
export type Units = Partial<
  Record<'input' | 'output' | 'total' | 'requested' | 'images' | 'characters' | 'ms', number>
>;
export type PriceRow = {
  alias: string;
  name: string;
  upstream: string;
  vendor: string;
  kind: Capability;
  rate: Rate | null;
  changed: string | null;
};
export type Totals = {
  calls: number;
  success: number;
  failed: number;
  blocked: number;
  active: number;
  unknown: number;
  cost: string;
  held: string;
  excess: number;
  uncovered: number;
};
export type Budget = Totals & {
  owner: string;
  project: string;
  amount: string | null;
  available: string | null;
  enabled: boolean;
};
export type Call = {
  id: string;
  request: string;
  job: string | null;
  owner: string;
  project: string;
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
  units: Units;
  rate: Rate | null;
  reserved: string | null;
  cost: string | null;
  original: string | null;
  reconciled: string | null;
};
export type Report = {
  current: string;
  month: string;
  totals: Totals & {
    tokens: string | null;
    images: string | null;
    characters: string | null;
    ms: string | null;
  };
  groups: (Totals & { key: string; label: string })[];
  logs: Call[];
  budgets: Budget[];
  prices: PriceRow[];
  projects: { owner: string; project: string }[];
  vendors: string[];
  aliases: string[];
};
