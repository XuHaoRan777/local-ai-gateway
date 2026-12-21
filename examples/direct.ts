// Standalone Node.js 24. Only built-in Node.js APIs are used.
import { readFile } from 'node:fs/promises';
const [, , base, action = 'discover'] = process.argv;
const signal = AbortSignal.timeout(30000);

async function json(path: string, body?: object) {
  const form = body instanceof FormData;
  const response = await fetch(base + path, {
    redirect: 'error',
    signal,
    method: body ? 'POST' : 'GET',
    headers: body && !form ? { 'Content-Type': 'application/json' } : {},
    body: form ? body : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    console.error(
      'http',
      response.status,
      data.code,
      data.requestId ?? response.headers.get('x-request-id'),
    );
    throw new Error();
  }
  return data;
}

async function live() {
  const session = await json('/v1/realtime/sessions', { mode: 'manual' });
  if (session.path !== '/v1/realtime' || !/^[a-f0-9]{64}$/.test(session.ticket)) throw new Error();
  await new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(base.replace('http:', 'ws:') + session.path, [
      'gateway.v1',
      'ticket.' + session.ticket,
    ]);
    socket.binaryType = 'arraybuffer';
    let bytes = 0;
    let finished = false;
    const stop = () => socket.close();
    signal.addEventListener('abort', stop, { once: true });
    socket.onmessage = ({ data }) => {
      if (data instanceof ArrayBuffer) {
        bytes += data.byteLength;
        return;
      }
      try {
        const event = JSON.parse(data);
        if (event.type === 'ready') {
          socket.send('{"type":"start"}');
          socket.send(new Uint8Array(event.inputRate));
          socket.send('{"type":"commit"}');
        } else if (event.type === 'done' || event.type === 'interrupted') {
          finished = true;
          socket.send('{"type":"close"}');
        } else if (event.type === 'error') {
          console.error('realtime', event.code, event.requestId);
          reject();
        }
      } catch {
        stop();
        reject();
      }
    };
    socket.onerror = () => reject();
    socket.onclose = ({ code }) => {
      signal.removeEventListener('abort', stop);
      if (code !== 1000 || !finished || signal.aborted) return reject();
      console.log(code, bytes);
      resolve();
    };
  });
}

try {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(base)) throw new Error();
  if (action === 'discover') {
    for (const op of (await json('/v1/models?view=verification')).operations)
      console.log(op.operation, op.adapted, op.status);
  } else if (action === 'chat' || action === 'invalid') {
    const content = action === 'chat' ? '用一句话描写清晨' : '';
    const result = await json('/v1/chat/completions', { messages: [{ role: 'user', content }] });
    console.log(result.choices[0].finish_reason, result.usage.total_tokens);
  } else if (action === 'json') {
    const catalog = await json('/v1/models?view=multimodal');
    if (
      !catalog.operations.some(
        (op: { operation: string; status: string; limits: { responseFormats: string[] } }) =>
          op.operation === 'chat' &&
          op.status === 'callable' &&
          op.limits.responseFormats.includes('json_object'),
      )
    )
      throw new Error();
    const messages = [{ role: 'user', content: '用 city 和 count 两个字段提取：上海有两座桥。' }];
    const response_format = { type: 'json_object' } as const;
    const data = await json('/v1/chat/completions', { messages, response_format });
    console.log(data.choices[0].message.content);
  } else if (action === 'vision' || action === 'compare') {
    const compare = action === 'compare';
    const view = await json('/v1/models?view=multimodal');
    const op = view.operations.find((item: { operation: string }) => item.operation === 'vision');
    if (
      op?.status !== 'callable' ||
      !op.limits.responseFormats.includes(compare ? 'json_schema' : 'text')
    )
      throw new Error();
    const files = await Promise.all(process.argv.slice(4, 6).map((path) => readFile(path)));
    if (files.length !== 2) throw new Error();
    const content = [];
    for (const file of files) {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(file)]), 'image');
      const { assetId } = await json('/v1/assets', form);
      content.push({ type: 'image_asset', assetId });
    }
    content.push({
      type: 'text',
      text: compare
        ? '按顺序列出两张图的主要颜色，并概括区别。'
        : '按顺序分别描述两张图的主要内容和颜色。',
    });
    const messages = [{ role: 'user', content }];
    if (compare) {
      const response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'compare_images',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['images', 'difference'],
            properties: {
              images: {
                type: 'array',
                minItems: 2,
                maxItems: 2,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['color'],
                  properties: { color: { type: 'string' } },
                },
              },
              difference: { type: 'string' },
            },
          },
        },
      };
      const data = await json('/v1/chat/completions', { messages, response_format });
      console.log(data.choices[0].message.content);
    } else {
      const first = await json('/v1/chat/completions', { messages });
      const reply = first.choices[0].message;
      console.log(reply.content);
      const next = await json('/v1/chat/completions', {
        messages: [...messages, reply, { role: 'user', content: '只说明第二张和第一张的区别。' }],
      });
      console.log(next.choices[0].message.content);
    }
  } else if (action === 'live') await live();
  else throw new Error();
} catch {
  console.error(signal.aborted ? 'cancelled' : 'request failed');
  process.exitCode = 1;
}
