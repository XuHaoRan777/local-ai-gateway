// Standalone Node.js 24. Only built-in Node.js APIs are used.
import { setTimeout as wait } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
// 隔离模式由调用方从凭据存储经标准输入传入，避免进入命令参数或示例文件。
const useProject = process.argv.at(-1) === '--project';
if (useProject) process.argv.pop();
const projectToken = useProject ? readFileSync(0, 'utf8').trim() : undefined;
const [, , base, action = 'discover'] = process.argv;
const signal = AbortSignal.timeout(30000);
const auth: Record<string, string> = {};
if (projectToken !== undefined) {
  if (!/^aigp_[\w-]{43}$/.test(projectToken) ||
      Buffer.from(projectToken.slice(5), 'base64url').toString('base64url') !== projectToken.slice(5))
    throw new Error('项目令牌格式无效');
  auth.Authorization = 'Bearer ' + projectToken;
}

function limit(code: unknown) {
  if (code === 'PROJECT_MONTHLY_LIMIT')
    console.error(code, '等到北京时间下月或调高月限，月限为 0 时须请管理员调高或解除');
  if (code === 'PROJECT_CONCURRENCY_LIMIT')
    console.error(code, '等在途调用结束或调高并发，并发上限为 0 时须请管理员调高或解除');
}

// 排障只输出固定分类与请求 ID，忽略正文、厂商原文和未知扩展。
function trace(response: Response) {
  const h = response.headers;
  const id = h.get('x-request-id');
  const original = h.get('x-original-request-id');
  if (id && /^[a-f\d-]{36}$/i.test(id)) console.error('X-Request-Id', id);
  if (original && /^[a-f\d-]{36}$/i.test(original)) console.error('X-Original-Request-Id', original);
  const flag = (name: string) => {
    const value = h.get(name);
    return value === 'true' ? true : value === 'false' ? false : undefined;
  };
  show({ stage: h.get('x-failure-stage'), upstreamState: h.get('x-upstream-state'),
    retryable: flag('x-retryable'), duplicateChargeRisk: flag('x-duplicate-charge-risk') });
}

// 直连示例可单文件运行。JSON.parse 会折叠同名键，核对字符串外的键数再使用事件。
function readEvent(raw: string) {
  let keys = 0, quoted = false;
  for (let i = 0; i < raw.length; i++) {
    if (quoted && raw[i] === '\\') i++;
    else if (raw[i] === '"') quoted = !quoted;
    else if (!quoted && raw[i] === ':') keys++;
  }
  const event = JSON.parse(raw, (_, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) keys -= Object.keys(value).length;
    return value;
  });
  if (keys) throw new Error();
  return event;
}

function show(data?: Record<string, unknown>, started = false) {
  if (!data || Object.keys(data).length !== 4) return;
  const { stage, upstreamState, retryable, duplicateChargeRisk } = data;
  if (typeof stage === 'string' && typeof upstreamState === 'string' &&
      ['validation','selection','upstream','polling','result','gateway'].includes(stage) &&
      ['not_sent','possible','received','rejected'].includes(upstreamState) &&
      typeof retryable === 'boolean' && duplicateChargeRisk === (upstreamState !== 'not_sent') &&
      (stage !== 'result' || upstreamState !== 'not_sent') &&
      (stage !== 'polling' || upstreamState === 'possible' || upstreamState === 'received') &&
      (!started || upstreamState !== 'not_sent') &&
      (upstreamState !== 'rejected' || stage === 'upstream' || stage === 'gateway') &&
      (!retryable || !duplicateChargeRisk))
    console.error(stage, upstreamState, { retryable, duplicateChargeRisk });
}

async function json(path: string, body?: object, idempotencyKey?: string, method?: 'POST' | 'DELETE') {
  const form = body instanceof FormData;
  const response = await fetch(base + path, {
    redirect: 'error',
    signal,
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(path.startsWith('/v1/') ? auth : {}),
      ...(body && !form ? { 'Content-Type': 'application/json' } : {}),
      ...(path.startsWith('/v1/realtime/') ? { 'X-Error-Details': '1' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey, 'X-Verify-Capability': '1' } : {}),
    },
    body: form ? body : JSON.stringify(body),
  });
  if (['tools', 'alignment', 'transcribe'].includes(action) && body) console.log('X-Request-Id', response.headers.get('x-request-id'));
  if (!response.ok || path.startsWith('/v1/realtime/') || response.headers.has('x-original-request-id') ||
      path.startsWith('/v1/voice-designs'))
    trace(response);
  const data = path.startsWith('/v1/voice-designs/') ? readEvent(await response.text()) : await response.json();
  if (!response.ok) {
    limit(data.code);
    console.error(
      'http',
      response.status,
      typeof data.code === 'string' && /^[A-Z_]{1,40}$/.test(data.code) ? data.code : 'UNKNOWN',
    );
    throw new Error();
  }
  return data;
}

async function design(id: string) {
  const root = '/v1/voice-designs';
  if (action === 'designs') {
    const { targets, designs } = await json(root);
    console.log(targets, designs);
    return;
  }
  if (!/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(id)) throw new Error();
  const path = root + '/' + id;
  if (action === 'design-create') {
    const { targets } = await json(root);
    if (targets.length !== 1) throw new Error();
    console.log(targets[0].alias, '百炼北京将保存描述和试听文本。创建免费，后续合成按量计费。');
    const { design, preview } = await json(root, {
      id, prompt: '虚构的成年讲解员，温和清晰，语速自然。',
      previewText: '清晨的微风轻轻吹过树梢，远处传来了清脆的鸟鸣。',
    });
    console.log(design.id, design.status, Buffer.from(preview.base64, 'base64').length, 'bytes');
  } else if (action === 'design-get') {
    const data = await json(path);
    console.log(data.id, data.status, data.available, data.remoteDeletion, data.originalRequestId);
    if (data.diagnostic?.retryable === false) show(data.diagnostic);
  } else if (action === 'design-refresh' || action === 'design-delete') {
    const refresh = action === 'design-refresh';
    const data = await json(refresh ? path + '/refresh' : path, undefined, undefined, refresh ? 'POST' : 'DELETE');
    console.log(data.id, data.status, data.available, data.remoteDeletion);
  } else if (action === 'design-speech') {
    const response = await fetch(base + path + '/speech', {
      method: 'POST', redirect: 'error', signal, headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '欢迎来到今天的自然课堂。' }),
    });
    trace(response);
    if (!response.ok) {
      const { code } = await response.json();
      limit(code);
      console.error('http', response.status);
      throw new Error();
    }
    if (response.headers.get('content-type')?.split(';')[0] !== 'audio/wav') throw new Error();
    const bytes = Buffer.from(await response.arrayBuffer());
    console.log('audio/wav', bytes.length, 'bytes', response.headers.get('x-audio-duration-ms'), 'ms');
  } else throw new Error();
}

async function live(captions = false) {
  const asr = action === 'asr';
  const direction = asr ? 'input' : process.argv[5] ?? 'both';
  let pcm: Buffer | undefined;
  if (captions) {
    const [op] = (await json(asr ? '/v1/models?view=realtime_asr' : '/v1/models?view=realtime_transcripts')).operations;
    if (op.status !== 'callable' || !op.limits.directions.includes(direction)) throw new Error();
    console.log(op.limits.notice);
    pcm = await readFile(process.argv[4]);
    if (pcm.length < 3200 || pcm.length > (asr ? 960000 : 1920000) || pcm.length % 2) throw new Error();
  }
  const session = await json(asr ? '/v1/realtime/transcription-sessions' : '/v1/realtime/sessions', {
    mode: 'manual', ...(captions && !asr ? { transcription: direction } : {}),
  });
  if (captions && !asr && session.transcription !== direction) throw new Error();
  if (session.path !== (asr ? '/v1/realtime/transcription' : '/v1/realtime') || !/^[a-f0-9]{64}$/.test(session.ticket)) throw new Error();
  await new Promise<void>((resolve, reject) => {
    const protocols = ['gateway.v1', 'ticket.' + session.ticket];
    // Node.js 24 的 WebSocketInit 支持同时指定子协议和 HTTP 头。
    const init = { protocols, headers: auth };
    const socket = new WebSocket(base.replace('http:', 'ws:') + session.path,
      useProject ? init as unknown as string[] : protocols);
    socket.binaryType = 'arraybuffer';
    let bytes = 0;
    let retry = captions;
    function say(rate: number) {
      socket.send('{"type":"start"}');
      if (pcm) {
        for (let i = 0; i < pcm.length; i += 1280) socket.send(pcm.subarray(i,i+1280));
      } else socket.send(new Uint8Array(rate));
      socket.send('{"type":"commit"}');
      if (retry) socket.send('{"type":"interrupt"}');
    }
    let finished = false;
    let ready = false;
    const stop = () => socket.close();
    signal.addEventListener('abort', stop, { once: true });
    socket.onmessage = ({ data }) => {
      if (data instanceof ArrayBuffer) {
        if (asr) { stop(); reject(); return; }
        bytes += data.byteLength;
        return;
      }
      try {
        const event = readEvent(data);
        if (event.type === 'ready') {
          ready = true;
          if (captions && !asr && event.transcription !== direction) throw new Error();
          say(event.inputRate);
        } else if (event.type === 'caption') {
          console.log(event.turnId, event.direction, event.phase, event.update, event.text.length);
        } else if (event.type === 'interrupted' && retry) {
          console.log('interrupted', event.turnId);
          retry = false;
          say(session.inputRate);
        } else if (event.type === 'done' || event.type === 'interrupted') {
          if (captions && event.type !== 'done') throw new Error();
          finished = true;
          socket.send('{"type":"close"}');
        } else if (event.type === 'error') {
          limit(event.code);
          if (!event.diagnostic?.retryable) show(event.diagnostic, ready);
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
  if (action === 'designs' || action.startsWith('design-')) {
    await design(process.argv[4]);
  } else if (action === 'metrics') {
    console.log(await json('/v1/usage?view=metrics'));
  } else if (action === 'usage') {
    const { month, calls, active, blocked } = await json('/v1/usage');
    console.log({ month, calls, active, blocked });
  } else if (action === 'purposes') {
    for (const p of (await json('/v1/models?view=purposes')).purposes)
      console.log(p.purpose, p.base, p.source, p.status, p.reason, p.alias ?? '—',
        ...(p.projectMode ? [p.projectMode] : []));
  } else if (action === 'discover') {
    for (const op of (await json('/v1/models?view=verification')).operations)
      console.log(op.operation, op.adapted, op.status);
  } else if (action === 'chat' || action === 'invalid') {
    const content = action === 'chat' ? '用一句话描写清晨' : '';
    const result = await json('/v1/chat/completions', { messages: [{ role: 'user', content }] });
    console.log(result.choices[0].finish_reason, result.usage.total_tokens);
  } else if (['text-stream', 'text-length', 'text-cancel'].includes(action)) {
    const catalog = await json('/v1/models?view=conversation');
    if (
      catalog.operations.find((op: { operation: string }) => op.operation === 'chat_stream')
        ?.status !== 'callable'
    )
      throw new Error();
    const content =
      action === 'text-stream'
        ? '用三句话描写清晨的山谷，每句话单独一行。'
        : '直接从一写到一百五十，数字之间用空格隔开，不要省略。';
    const messages = [{ role: 'user' as const, content }];
    const max_tokens = action === 'text-length' ? 64 : 1024;
    const res = await fetch(base + '/v1/chat/completions', {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { ...auth, 'Content-Type': 'application/json', 'X-Error-Details': '1' },
      body: JSON.stringify({ messages, max_tokens, stream: true }),
    });
    console.log('X-Request-Id', res.headers.get('x-request-id'));
    if (!res.ok) {
      trace(res);
      if (res.status === 429) limit((await res.json()).code);
      throw new Error();
    }
    if (res.status !== 200 || !res.headers.get('content-type')?.startsWith('text/event-stream'))
      throw new Error();
    let pending = '',
      cancelled = false,
      started = false;
    let done;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    // 网关用一个空行结束每个单行 data。提前退出会关闭 fetch 响应。
    read: for await (const chunk of res.body!) {
      pending += decoder.decode(chunk, { stream: true });
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop()!;
      for (const frame of frames) {
        if (done || !frame.startsWith('data:')) throw new Error();
        const event = readEvent(frame.slice(5));
        if (event.type === 'error') {
          if (event.retryable === event.diagnostic?.retryable) show(event.diagnostic, true);
          throw new Error();
        }
        if (event.type === 'done' && started && ['stop', 'length'].includes(event.finish_reason)) {
          done = event;
          continue;
        }
        if (event.type !== 'delta' || typeof event.text !== 'string') throw new Error();
        started = true;
        process.stdout.write(event.text);
        if (action === 'text-cancel') {
          cancelled = true;
          break read;
        }
      }
    }
    if (cancelled) console.log('\ncancel');
    else {
      if (!done || pending || decoder.decode()) throw new Error();
      console.log('\n' + done.finish_reason, done.usage);
    }
  } else if (action === 'tools') {
    const catalog = await json('/v1/models?view=conversation');
    if (
      catalog.operations.find((op: { operation: string }) => op.operation === 'chat_tools')
        ?.status !== 'callable'
    )
      throw new Error();
    const tools = [
      {
        type: 'function',
        function: {
          name: 'read_sample',
          description: '读取指定样本的测试值',
          strict: true,
          parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['slot'],
            properties: { slot: { type: 'string', enum: ['A', 'B'] } },
          },
        },
      },
    ];
    const messages: object[] = [
      {
        role: 'user',
        content:
          '请先用一句话说明计划，并在同一回复中分别调用 read_sample 查询 A 和 B。只使用测试值。',
      },
    ];
    const specified = { type: 'function', function: { name: 'read_sample' } } as const;
    // 固定三次请求。第一项明确拒绝，其余只返回预设样本，不从模型参数执行操作。
    for (const tool_choice of ['required', specified, 'none'] as const) {
      const data = await json('/v1/chat/completions', { messages, tools, tool_choice });
      const choice = data.choices[0];
      console.log(choice.finish_reason, data.usage, JSON.stringify(choice.message.content));
      if (choice.finish_reason === 'stop') break;
      const calls = choice.message.tool_calls;
      messages.push(choice.message);
      for (const call of [...calls].reverse()) {
        const declined = tool_choice === 'required' && call === calls[0];
        // ID 负责关联。结果里也带上非敏感样本名，便于模型解释乱序回传的各项。
        const { slot } = JSON.parse(call.function.arguments);
        if (slot !== 'A' && slot !== 'B') throw new Error();
        const content = JSON.stringify(
          declined ? { slot, status: 'declined' } : { slot, value: 42 },
        );
        console.log('tool', declined ? 'declined' : 'answered');
        messages.push({ role: 'tool', tool_call_id: call.id, content });
      }
      if (tool_choice === 'required')
        messages.push({
          role: 'user',
          content:
            '请先用一句话说明你要做什么，在同一条回复中再调一次 read_sample 查询 B。拿到结果后汇总两轮，明确指出被拒绝的项。',
        });
    }
  } else if (action === 'json') {
    const catalog = await json('/v1/models?view=purposes');
    if (
      !catalog.purposes.some(
        (op: { purpose: string; status: string; limits: { responseFormats: string[] } }) =>
          op.purpose === 'structured' &&
          op.status === 'callable' &&
          op.limits.responseFormats.includes('json_object'),
      )
    )
      throw new Error();
    const messages = [{ role: 'user', content: '用 city 和 count 两个字段提取：上海有两座桥。' }];
    const response_format = { type: 'json_object' } as const;
    const data = await json('/v1/chat/completions', { messages, response_format });
    console.log(data.choices[0].message.content);
  } else if (action === 'detect') {
    const view = await json('/v1/models?view=detection');
    const op = view.operations.find((o: { operation: string }) => o.operation === 'image_detect');
    const assetId = process.argv[4];
    if (!assetId || op?.status !== 'callable' || op.operation !== 'image_detect' ||
        !op.limits.sources.includes('vision_estimate')) throw new Error();
    const target = process.argv[5];
    const body = {
      assetId, source: 'vision_estimate' as const, keypoints: ['中心'],
      ...(target ? { mode: 'target' as const, target } : { mode: 'subject' as const }),
    };
    const result = await json('/v1/images/detections', body);
    // 框和点已经在浏览器转正后的原图上。给出等比显示到 400px 宽时的叠图坐标。
    const scale = 400 / result.width;
    if (!result.objects.length) console.log('未检出');
    for (const { label, bbox, keypoints } of result.objects) {
      const { x, y, width, height } = bbox;
      console.log(label, x * scale, y * scale, width * scale, height * scale);
      for (const point of keypoints) console.log(point.name, point.x * scale, point.y * scale);
    }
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
  } else if (action === 'output' && process.argv[4]) {
    const [, , , , key, assetId] = process.argv;
    const catalog = await json('/v1/models?view=images');
    const op = catalog.operations.find((o: { operation: string }) =>
      o.operation === (assetId ? 'image_edit' : 'image_generate'));
    if (!op?.limits?.output?.local.report) console.log('请先检查默认配置，恢复时按原键原请求查找');
    const result = assetId
      ? await json('/v1/images/edits', { prompt: '山间的晨雾', referenceAssetIds: [assetId], output: { preserveSize: true } }, key)
      : await json('/v1/images/generations', { prompt: '山间的晨雾', output: {} }, key);
    console.log(result.jobId);
    for (;;) {
      const job = await json('/v1/jobs/' + result.jobId + '?view=output');
      if (['succeeded', 'failed', 'needs_review'].includes(job.status)) {
        console.log(job.status, job.error, JSON.stringify(job.reports));
        for (const id of job.results) {
          const file = await fetch(base + '/v1/assets/' + id + '/content', { signal, headers: auth, redirect: 'error' });
          if (!file.ok) throw new Error();
          console.log(file.headers.get('content-type'), (await file.arrayBuffer()).byteLength);
        }
        break;
      }
      await wait(500, undefined, { signal });
    }
  } else if (action === 'transcription-job') {
    const { operations: [op] } = await json('/v1/models?view=transcription_jobs');
    if (op?.status !== 'callable' || !process.argv[4]) throw new Error();
    const url = base + '/v1/audio/transcription-jobs';
    const headers = { ...auth, 'X-Transcription-Key': randomBytes(32).toString('base64url') };
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(await readFile(process.argv[4]))]), 'voice');
    const submitted = await fetch(url, {
      method: 'POST', body: form, headers, signal, redirect: 'error',
    }).catch(() => undefined);
    if (submitted) {
      trace(submitted);
      if (submitted.status === 429) limit((await submitted.json()).code);
      else await submitted.body?.cancel();
      if (submitted.status < 500 && submitted.status !== 202) throw new Error();
    }
    // 即使受理应答丢失也只查原任务。示例退出即丢失凭据。
    const read = { headers, signal: AbortSignal.timeout(30000 + op.limits.timeoutSeconds * 1000),
      redirect: 'error' } as const;
    if (process.argv[5] === 'cancel') {
      const cancelled = await fetch(url + '/cancel', { ...read, method: 'POST' });
      await cancelled.body?.cancel();
      if (!cancelled.ok) throw new Error();
    }
    for (;;) {
      const response = await fetch(url, read);
      trace(response);
      if (!response.ok) throw new Error();
      const job = await response.json();
      if (job.status !== 'running') {
        console.log(job.requestId, job.status, job.error?.code ?? job.result?.text.length ?? 0);
        if (job.status === 'failed') process.exitCode = 1;
        break;
      }
      await wait(500, undefined, { signal: read.signal });
    }
  } else if (action === 'transcribe') {
    const { operations: [op] } = await json('/v1/models?view=transcription');
    if (op?.status !== 'callable' || !process.argv[4]) throw new Error();
    const options = op.limits.diarization === 'required' ? { diarization: true, subtitle: 'srt' }
      : op.limits.subtitles.includes('srt') ? { subtitle: 'srt' } : { language: 'auto' };
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(await readFile(process.argv[4]))]), 'voice');
    form.set('options', JSON.stringify(options));
    const result = await json('/v1/audio/transcriptions', form);
    console.log(result.outcome, result.segments?.length ?? 0, 'segments', result.subtitle?.length ?? 0, 'SRT');
  } else if (action === 'alignment') {
    const { operations } = await json('/v1/models?view=alignment');
    const op = operations.find((item: {operation:string}) => item.operation === 'speech_alignment');
    const voice = op?.voices.find((item: {voice:string}) => item.voice === 'xunanchuan_v3.1');
    if (op?.status !== 'callable' || !voice?.granularities.includes('character') ||
        !voice.formats.some((f: {format:string; sampleRates:number[]}) =>
          f.format === 'pcm' && f.sampleRates.includes(24000))) throw new Error();
    const { audio, alignment, durationMs } = await json('/v1/audio/speech', {
      input: '一，二。三，四。', voice: voice.voice, format: 'pcm', sampleRate: 24000,
      speed: 1.2, language: 'zh', emotion: 'happy', alignment: {granularity:'character'},
    });
    const bytes = Buffer.from(audio.base64, 'base64');
    if (audio.format !== 'pcm' || audio.codec !== 'pcm_s16le' || audio.source !== 'unwrapped' ||
        audio.sampleRate !== 24000 || audio.channels !== 1 || bytes.length % 2 ||
        durationMs !== bytes.length * 500 / audio.sampleRate || alignment.source !== 'provider' ||
        alignment.granularity !== 'character' || !alignment.characters.length) throw new Error();
    let end = 0;
    for (const {text, startMs, endMs} of alignment.characters) {
      if (!text.trim() || !(startMs >= end && startMs < endMs && endMs <= durationMs)) throw new Error();
      console.log(text, startMs, endMs);
      end = endMs;
    }
    console.log(alignment.source, audio.source, bytes.length / 2, 'samples', durationMs, 'ms');
  } else if (action === 'pcm' || action === 'pcm-stream') {
    const { operations } = await json('/v1/models?view=speech');
    const operation = action === 'pcm' ? 'speech' : 'speech_stream';
    const voice = 'xunanchuan_v3.1';
    const choice = operations.find((op: {operation:string}) => op.operation === operation)
      ?.voices.find((v: {voice:string}) => v.voice === voice);
    if (!choice?.formats.some((f: {format:string|null;sampleRates:number[]}) =>
      f.format === 'pcm' && f.sampleRates.includes(24000))) throw new Error();
    const res = await fetch(base + '/v1/audio/speech' + (action === 'pcm' ? '' : '/stream'), {
      method:'POST', headers:{...auth,'Content-Type':'application/json'}, redirect:'error', signal,
      body:JSON.stringify({input:'早上好，今天阳光很好。', voice, language:'zh',
        emotion:'happy', format:'pcm', sampleRate:24000}),
    });
    const id = res.headers.get('x-request-id');
    if (!res.ok) {
      trace(res);
      if (res.status === 429) limit((await res.json()).code);
      throw new Error();
    }
    if (res.headers.get('x-audio-codec') !== 'pcm_s16le' ||
        res.headers.get('x-audio-channels') !== '1' ||
        res.headers.get('x-audio-sample-rate') !== '24000') throw new Error();
    let bytes = 0;
    const reader = res.body!.getReader();
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      if (!bytes && action === 'pcm-stream') console.log('first',value.length);
      bytes += value.length;
    }
    if (!bytes || bytes % 2) throw new Error();
    console.log(id,res.headers.get('x-audio-source'),bytes/2,'samples',bytes*500/24000,'ms');
  } else if (action === 'captions' || action === 'asr') await live(true);
  else if (action === 'live') await live();
  else throw new Error();
} catch {
  if (action === 'design-create') console.error('请用原 ID 执行 design-get 核对，勿自动重建。');
  console.error(signal.aborted ? 'cancelled' : 'request failed');
  process.exitCode = 1;
}
