import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Purpose } from '../../packages/contracts/purposes.ts';
import { sql } from './legacy-fixture.ts';
import { chat, images, edits, stats, baseURL } from './public-helpers.ts';
import { type Headers, send, snapshot } from './project-fixture.ts';
import { open, refuse, ticket } from './project-live.ts';
import { sdk, body, file, image, job } from './project-resources.ts';
import { waitUntil } from './vision.ts';

type SetRoute = (purpose: Purpose, alias?: string | null) => Promise<unknown>;
function check(id: string, request: string | undefined, alias: string) {
  assert.match(request!, /^[a-f0-9-]{36}$/);
  assert.equal(
    sql(`select owner,alias from calls where request='${request}'`),
    'project:' + id + '|' + alias,
  );
}

export async function routedCalls(
  a: Headers,
  b: Headers,
  id: string,
  other: string,
  set: SetRoute,
) {
  const client = sdk(a.Authorization.slice(7));
  const second = sdk(b.Authorization.slice(7));
  const actual = (r: { xRequestId?: string }, alias: string) => check(id, r.xRequestId, alias);
  actual(await client.chat(body()), 'route-chat');
  check(other, (await second.chat(body())).xRequestId, 'project-chat');
  const response_format = { type: 'json_object' } as const;
  actual(await client.chat({ ...body(), response_format }), 'route-json');
  const assetId = (await client.upload(await image())).data.assetId;
  const vision = {
    messages: [
      { role: 'user' as const, content: [{ type: 'image_asset' as const, assetId }] },
      { role: 'assistant' as const, content: 'ok' },
      ...body().messages,
    ],
  };
  actual(await client.chat(vision), 'route-chat');
  actual(await client.chat({ ...vision, response_format }), 'route-chat');
  await set('vision', null);
  const muted = await snapshot();
  await send(chat, 422, a, { ...vision, response_format });
  await send(chat, 400, a, { ...vision, stream: true });
  assert.deepEqual(await snapshot(), muted);
  await set('vision', 'route-chat');
  actual(
    await client.detect({ assetId, mode: 'subject', source: 'vision_estimate' }),
    'route-chat',
  );
  const stream = await client.chatStream(body());
  for await (const e of stream.data) assert.notEqual(e.type, 'error');
  actual(stream, 'route-json');
  const tools = [
    {
      type: 'function',
      function: {
        name: 'sample',
        strict: true,
        parameters: {
          type: 'object',
          additionalProperties: false,
          required: ['slot'],
          properties: { slot: { type: 'string' } },
        },
      },
    },
  ];
  const initial = await send(chat, 200, a, { ...body(), tools });
  assert.equal(initial.model, 'route-chat');
  const answer = initial.choices[0].message;
  const results = answer.tool_calls.map((c: { id: string }) => ({
    role: 'tool',
    tool_call_id: c.id,
    content: 'ok',
  }));
  const final = await send(chat, 200, a, {
    tools,
    messages: [...body().messages, answer, ...results],
    tool_choice: 'none',
  });
  assert.equal(final.model, 'route-chat');

  const idempotencyKey = randomUUID();
  const input = { prompt: 'project-routes' };
  await set('image_edit', 'route-image');
  const rules = await snapshot();
  const pair = { ...input, referenceAssetIds: [assetId, assetId] };
  await send(edits, 400, a, pair);
  const png = { ...input, output: { outputFormat: 'png' as const } };
  await send(images, 422, b, png);
  assert.deepEqual(await snapshot(), rules);
  const mapped = await client.generate(png);
  assert.equal((await job(a, mapped.data.jobId)).status, 'succeeded');
  await set('image_edit', 'project-image');
  const created = await client.generate(input, { idempotencyKey });
  const separate = await second.generate(input, { idempotencyKey });
  assert.notEqual(created.data.jobId, separate.data.jobId);
  check(id, created.originalRequestId, 'route-image');
  check(other, separate.originalRequestId, 'project-image');
  for (const [h, value] of [
    [a, created],
    [b, separate],
  ] as const)
    assert.equal((await job(h, value.data.jobId)).status, 'succeeded');
  const edit = await client.edit(pair);
  assert.equal((await job(a, edit.data.jobId)).status, 'succeeded');
  check(id, edit.originalRequestId, 'project-image');
  assert.equal(sql(`select metrics->>'inputImages' from calls where request='${edit.originalRequestId}'`), '2');
  await set('image_generate', null);
  const quiet = await snapshot();
  assert.equal(
    (await client.generate(input, { idempotencyKey })).originalRequestId,
    created.originalRequestId,
  );
  await send(images, 409, { ...a, 'Idempotency-Key': idempotencyKey }, { prompt: 'changed' });
  await send(images, 422, a, input);
  await send('/v1/jobs/' + created.data.jobId + '?view=output', 404, b);
  assert.deepEqual(await snapshot(), quiet);

  actual(await client.speech({ input: 'project-default' }), 'project-speech');
  actual(await client.transcribe(await file()), 'route-basic');
  console.log(
    'PASS project-specific chat, image, speech and file targets, original image keys and accounting',
  );
}

export async function liveRoutes(
  user: Headers,
  a: Headers,
  b: Headers,
  id: string,
  set: SetRoute,
  primary: (alias: string) => Promise<void>,
) {
  const unused = await ticket(a);
  const inherited = await ticket(b);
  await primary('route-live');
  await primary('project-live');
  await refuse(inherited, b);
  const session = open(unused, a);
  assert.equal(await session.next(), 'ready');
  const other = open(await ticket(b), b);
  assert.equal(await other.next(), 'ready');
  const studio = open(
    await send('/studio/realtime/sessions', 201, user, {
      model: 'project-live',
      voice: 'Theo Calm',
    }),
    { Origin: baseURL },
  );
  assert.equal(await studio.next(), 'ready');
  const stale = await ticket(a);
  const before = await stats();
  await set('realtime', null);
  await set('realtime', 'route-live');
  await refuse(stale, a);
  assert.equal(await session.next(), 'error');
  assert.equal((await session.closed)[0], 1011);
  assert.deepEqual(await stats(), before);
  for (const s of [other, studio]) {
    s.say();
    while ((await s.next()) !== 'done') {
      /* audio */
    }
    s.socket.send('{"type":"close"}');
    await s.closed;
  }
  await waitUntil(async () => !(await send('/v1/usage', 200, a)).active);
  assert.equal(
    sql(`select string_agg(alias,',' order by alias) from calls
    where owner='project:${id}' and code='CONFIG_CHANGED'`),
    'route-live',
  );
  console.log(
    'PASS realtime rebinding, stale upgrades denied, unrelated studio and project remained live',
  );
}
