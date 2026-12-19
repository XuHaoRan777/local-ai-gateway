import { generate } from '../../apps/web/public/client.ts';
import { writeFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const base = 'http://127.0.0.1:18787';
const headers = { 'Sec-Fetch-Site': 'same-origin', 'X-Studio': '1', 'Content-Type': 'application/json' };
const { secret } = (await (
  await fetch(base + '/studio/tokens', {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'standalone' }),
  })
).json()) as any;
const { models } = (await (
  await fetch(base + '/v1/models', { headers: { Authorization: 'Bearer ' + secret } })
).json()) as any;
await mkdir('.local/reports', { recursive: true });
process.chdir('.local/reports');
await writeFile(
  'sample.png',
  Buffer.from(await (await fetch('http://127.0.0.1:19090/image')).arrayBuffer()),
);
const job = await generate(
  secret,
  models.find((x: any) => x.alias.startsWith('model-')).alias,
  'Sample',
  'sample.png',
  base,
);
assert.equal(job.status, 'succeeded');
assert.equal(job.results.length, 1);
console.log('PASS standalone TypeScript client');
