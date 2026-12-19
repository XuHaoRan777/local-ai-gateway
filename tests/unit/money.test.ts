import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amount, measure, nano, quantities } from '../../apps/api/src/modules/billing/money.ts';
test('fixed precision CNY, rounding once per invocation', () => {
  assert.equal(nano('0.10') + nano('0.20'), nano('0.30'));
  assert.equal(
    measure({ unit: 'tokens', input: '0.0001', output: '0.0001', ceiling: 10 }, { input: 1, output: 2 }),
    '0.000000001',
  );
  assert.equal(measure({ unit: 'minute', price: '0.1' }, { ms: 60001 }), '0.100001667');
  assert.equal(measure({ unit: 'minute', price: '0.1' }, {}, true), '1.000000000');
  assert.equal(measure({ unit: 'characters', price: '2.5' }, { characters: 41 }), '0.010250000');
  assert.equal(
    measure({ unit: 'total', price: '0.5', ceiling: 5000 }, { input: 12, output: 17 }),
    '0.000014500',
  );
  for (const value of ['-1', '1e2', '1000000000', '0.0000000001', '', Infinity, null])
    assert(!amount.safeParse(value).success);
});
test('unknown, free, measured zero and invalid usage are distinct', () => {
  assert.equal(measure(null, { images: 1 }), null);
  assert.equal(measure({ unit: 'request', price: '0' }, {}), '0.000000000');
  assert.equal(measure({ unit: 'tokens', input: '1', output: '1', ceiling: 100 }, { input: 0 }), null);
  assert.equal(
    measure({ unit: 'tokens', input: '1', output: '1', ceiling: 100 }, { input: 0, output: 0 }),
    '0.000000000',
  );
  assert.deepEqual(quantities({ total: NaN, input: 1.5, output: -1, images: 0, private: 123 } as any), {
    images: 0,
  });
});

test('do not treat missing split tokens as free or discard unclassified totals', () => {
  const rate = { unit: 'tokens', input: '1', output: '3', ceiling: 10000 } as const;
  assert.equal(measure(rate, { input: 10, output: 30, total: 55 }), null);
  assert.equal(measure(rate, {}, true), '0.030000000');
  assert.equal(measure({ unit: 'total', price: '0', ceiling: 3000 }, {}), '0.000000000');
});
