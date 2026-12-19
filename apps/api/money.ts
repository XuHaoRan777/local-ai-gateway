import { z } from 'zod';
import type { Rate, Units } from '../../packages/contracts/billing.ts';

export const amount = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,9})?$/);
const ceiling = z.int().positive().max(1_000_000_000);
export const price = z.union([
  z.strictObject({ unit: z.enum(['request', 'image', 'characters', 'minute']), price: amount }),
  z.strictObject({ unit: z.literal('tokens'), input: amount, output: amount, ceiling }),
  z.strictObject({ unit: z.literal('total'), price: amount, ceiling }),
]);
// All money crosses the DB/JSON boundary as a decimal string. Round up once per call to 10^-9 CNY.
export function nano(s: string) {
  const [whole, part = ''] = s.split('.');
  return BigInt(whole + part.padEnd(9, '0'));
}
function decimal(n: bigint, divisor = 1n) {
  const digits = ((n + divisor - 1n) / divisor).toString().padStart(10, '0');
  return digits.slice(0, -9) + '.' + digits.slice(-9);
}
export function measure(rate: Rate | null, u: Units, hold = false): string | null {
  if (!rate) return null;
  switch (rate.unit) {
    case 'request':
      return decimal(nano(rate.price));
    case 'image': {
      const n = hold ? u.requested : u.images;
      return n == null ? null : decimal(nano(rate.price) * BigInt(n));
    }
    case 'characters':
      return u.characters == null ? null : decimal(nano(rate.price) * BigInt(u.characters), 10000n);
    case 'minute':
      return !hold && u.ms == null
        ? null
        : decimal(nano(rate.price) * BigInt(hold ? 600000 : u.ms!), 60000n);
    case 'total': {
      if (nano(rate.price) === 0n) return decimal(0n);
      const total = hold
        ? rate.ceiling
        : (u.total ?? (u.input != null && u.output != null ? u.input + u.output : null));
      return total == null ? null : decimal(nano(rate.price) * BigInt(total), 1000000n);
    }
    case 'tokens': {
      const a = nano(rate.input),
        b = nano(rate.output);
      if (hold) return decimal((a > b ? a : b) * BigInt(rate.ceiling), 1000000n);
      if (a === 0n && b === 0n) return decimal(0n);
      if ((a && u.input == null) || (b && u.output == null)) return null;
      // Do not silently drop unclassified (e.g. reasoning) tokens.
      if (u.total != null && u.input != null && u.output != null && u.total !== u.input + u.output)
        return null;
      return decimal(a * BigInt(u.input ?? 0) + b * BigInt(u.output ?? 0), 1000000n);
    }
  }
}
export function quantities(raw: Units) {
  const clean: Units = {};
  for (const key of ['input', 'output', 'total', 'images', 'requested', 'ms', 'characters'] as const) {
    const n = raw[key];
    if (n != null && Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000) clean[key] = n;
  }
  return clean;
}
