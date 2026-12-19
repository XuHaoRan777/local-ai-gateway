import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
// Node 24. Inject a project token at the calling application's boundary.
export async function generate(
  token: string,
  model: string,
  prompt: string,
  reference?: string,
  base = 'http://127.0.0.1:8787',
  idempotencyKey: string = randomUUID(),
) {
  async function request(path: string, body?: FormData | string) {
    const res = await fetch(base + '/v1/' + path, {
      method: body ? 'POST' : 'GET',
      body,
      headers: {
        Authorization: 'Bearer ' + token,
        ...(typeof body === 'string'
          ? { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey }
          : {}),
      },
    });
    if (!res.ok) throw new Error(await res.text());
    return res;
  }
  const { models } = (await (await request('models')).json()) as any;
  if (!models.some((m: any) => m.alias === model)) throw new Error('Model unavailable');
  const referenceAssetIds: string[] = [];
  if (reference) {
    const form = new FormData();
    form.append('file', new Blob([await readFile(reference)]), 'input.png');
    const { assetId } = (await (await request('assets', form)).json()) as any;
    referenceAssetIds.push(assetId);
  }
  const { jobId } = (await (
    await request('images/generations', JSON.stringify({ model, prompt, referenceAssetIds }))
  ).json()) as any;
  while (true) {
    await sleep(1000);
    const job = (await (await request('jobs/' + jobId)).json()) as any;
    if (['queued', 'running', 'submitting'].includes(job.status)) continue;
    for (const id of job.results) {
      const res = await request('assets/' + id + '/content');
      await writeFile(
        id + '.' + res.headers.get('content-type')!.split('/')[1],
        Buffer.from(await res.arrayBuffer()),
        { flag: 'wx' },
      );
    }
    return job;
  }
}
