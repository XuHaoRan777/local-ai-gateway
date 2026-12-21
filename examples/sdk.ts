import { setTimeout as wait } from 'node:timers/promises';
import { createGateway, GatewayError } from '../packages/sdk/index.ts';

const [, , baseUrl, action = 'discover', key] = process.argv;
const gateway = createGateway(baseUrl);
const signal = AbortSignal.timeout(30000);

async function run() {
  if (action === 'discover') {
    const { data } = await gateway.verification({ signal });
    for (const op of data.operations) {
      console.log(op.operation, op.adapted, op.status);
      for (const sample of data.verification.filter((s) => s.operation === op.operation))
        console.log(sample.status, sample.conditions, 'source' in sample ? sample.source : '');
    }
  } else if (action === 'chat' || action === 'invalid') {
    const content = action === 'chat' ? '用一句话描写清晨' : '';
    const { data } = await gateway.chat({ messages: [{ role: 'user', content }] }, { signal });
    console.log(data.choices[0].finish_reason, data.usage.total_tokens);
  } else if (action === 'image' && key) {
    // Save the key and original input before submitting. Reuse both if acceptance is unknown.
    const {
      data: { jobId },
    } = await gateway.generate({ prompt: '山间的晨雾' }, { idempotencyKey: key, signal });
    console.log(jobId);
    for (;;) {
      const { data } = await gateway.job(jobId, { signal });
      if (data.status === 'succeeded') {
        console.log(data.error ? 'partial' : 'complete', data.results.length);
        for (const asset of data.results) {
          const file = await gateway.content(asset, { signal });
          console.log(file.contentType, file.data.length);
        }
        break;
      }
      if (data.status === 'needs_review' || data.status === 'failed') {
        console.log(data.status);
        break;
      }
      await wait(500, undefined, { signal });
    }
  } else if (action === 'stream' || action === 'cancel') {
    const audio = await gateway.speechStream({ input: '早上好' }, { signal });
    let bytes = 0;
    for await (const chunk of audio.data) {
      bytes += chunk.length;
      if (action === 'cancel') audio.cancel();
    }
    console.log(audio.contentType, bytes);
  } else if (action === 'live') {
    const ticket = await gateway.ticket({ mode: 'manual' }, { signal });
    let bytes = 0;
    const code = await gateway.connect(
      ticket.data,
      (event, send) => {
        if (event.type === 'ready') {
          send('start');
          send(new Uint8Array(event.inputRate)); // half a second of mono PCM16 silence
          send('commit');
        } else if (event.type === 'audio') bytes += event.data.length;
        else if (event.type === 'done' || event.type === 'interrupted') send('close');
      },
      { signal },
    );
    console.log(code, bytes);
  } else throw new Error();
}

try {
  await run();
} catch (error) {
  if (error instanceof GatewayError) {
    const { status, code, requestId, xRequestId } = error.details;
    console.error(error.kind, status, code, requestId ?? xRequestId);
  } else console.error(signal.aborted ? 'cancelled' : 'invalid');
  process.exitCode = 1;
}
