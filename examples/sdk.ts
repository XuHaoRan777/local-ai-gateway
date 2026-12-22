import { setTimeout as wait } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import {
  createGateway,
  GatewayError,
  type ChatInput,
  type ChatToolsInput,
} from '../packages/sdk/index.ts';

import { readFileSync } from 'node:fs';
// 隔离模式由调用方从凭据存储经标准输入传入，避免进入命令参数或示例文件。
const useProject = process.argv.at(-1) === '--project';
if (useProject) process.argv.pop();
const projectToken = useProject ? readFileSync(0, 'utf8').trim() : undefined;
const [, , baseUrl, action = 'discover', key] = process.argv;
const gateway = createGateway(baseUrl, projectToken === undefined ? undefined : { projectToken });
const signal = AbortSignal.timeout(30000);

async function run() {
  if (action === 'designs') {
    const { targets, designs } = (await gateway.voiceDesigns({ signal })).data;
    console.log(targets, designs);
  } else if (action === 'design-create') {
    const { targets } = (await gateway.voiceDesigns({ signal })).data;
    if (targets.length !== 1) throw new Error();
    console.log(targets[0].alias, '百炼北京将保存描述和试听文本。创建免费，后续合成按量计费。');
    const { data, xRequestId } = await gateway.createVoiceDesign({
      id: key, prompt: '虚构的成年讲解员，温和清晰，语速自然。',
      previewText: '清晨的微风轻轻吹过树梢，远处传来了清脆的鸟鸣。',
    }, { signal });
    console.log(xRequestId, data.design.id, data.design.status,
      Buffer.from(data.preview.base64, 'base64').length, 'bytes');
  } else if (action === 'design-get') {
    const { data, xRequestId, originalRequestId, diagnostic } = await gateway.voiceDesign(key, { signal });
    console.log(xRequestId, data.id, data.status, data.available, data.remoteDeletion, originalRequestId);
    if (diagnostic) console.error(diagnostic);
  } else if (action === 'design-refresh' || action === 'design-delete') {
    const { data, xRequestId } = action === 'design-refresh'
      ? await gateway.refreshVoiceDesign(key, { signal }) : await gateway.deleteVoiceDesign(key, { signal });
    console.log(xRequestId, data.id, data.status, data.available, data.remoteDeletion);
  } else if (action === 'design-speech') {
    const { data, audio, xRequestId } = await gateway.designSpeech(key,
      { input: '欢迎来到今天的自然课堂。' }, { signal });
    console.log(xRequestId, 'audio/wav', data.length, 'bytes', audio?.durationMs, 'ms');
  } else if (action === 'metrics') {
    console.log((await gateway.usageMetrics()).data);
  } else if (action === 'usage') {
    const { month, calls, active, blocked } = (await gateway.usage()).data;
    console.log({ month, calls, active, blocked });
  } else if (action === 'purposes') {
    const { data } = await gateway.purposes({ signal });
    for (const p of data.purposes) console.log(p.purpose, p.base, p.source, p.status, p.reason,
      p.status === 'callable' ? p.alias : '—', ...(p.projectMode ? [p.projectMode] : []));
  } else if (action === 'discover') {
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
  } else if (['text-stream', 'text-length', 'text-cancel'].includes(action)) {
    const catalog = (await gateway.conversation({ signal })).data;
    if (catalog.operations.find((op) => op.operation === 'chat_stream')?.status !== 'callable')
      throw new Error();
    const content =
      action === 'text-stream'
        ? '用三句话描写清晨的山谷，每句话单独一行。'
        : '直接从一写到一百五十，数字之间用空格隔开，不要省略。';
    const messages = [{ role: 'user' as const, content }];
    const max_tokens = action === 'text-length' ? 64 : 1024;
    const result = await gateway.chatStream({ messages, max_tokens }, { signal, errorDetails: true });
    console.log('X-Request-Id', result.xRequestId);
    for await (const event of result.data) {
      if (event.type === 'done') {
        console.log('\n' + event.finish_reason, event.usage);
      } else {
        process.stdout.write(event.text);
        if (action === 'text-cancel') {
          console.log('\ncancel');
          break;
        }
      }
    }
  } else if (action === 'tools') {
    const catalog = (await gateway.conversation({ signal })).data;
    if (catalog.operations.find((op) => op.operation === 'chat_tools')?.status !== 'callable')
      throw new Error();
    const tools: ChatToolsInput['tools'] = [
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
    const messages: ChatToolsInput['messages'] = [
      {
        role: 'user',
        content:
          '请先用一句话说明计划，并在同一回复中分别调用 read_sample 查询 A 和 B。只使用测试值。',
      },
    ];
    const specified = { type: 'function', function: { name: 'read_sample' } } as const;
    // 固定三次请求。第一项明确拒绝，其余只返回预设样本，不从模型参数执行操作。
    for (const tool_choice of ['required', specified, 'none'] as const) {
      const { data, xRequestId } = await gateway.chatTools(
        { messages, tools, tool_choice },
        { signal },
      );
      console.log('X-Request-Id', xRequestId);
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
    const catalog = (await gateway.purposes({ signal })).data;
    if (
      !catalog.purposes.some(
        (op) =>
          op.purpose === 'structured' &&
          op.status === 'callable' &&
          op.limits && 'responseFormats' in op.limits &&
          op.limits.responseFormats.some(format => format === 'json_object'),
      )
    )
      throw new Error();
    const messages: ChatInput['messages'] = [
      { role: 'user', content: '用 city 和 count 两个字段提取：上海有两座桥。' },
    ];
    const response_format = { type: 'json_object' } as const;
    const { data } = await gateway.chat({ messages, response_format }, { signal });
    console.log(data.choices[0].message.content);
  } else if (action === 'detect') {
    const view = (await gateway.detection({ signal })).data;
    const op = view.operations.find(o => o.operation === 'image_detect');
    const assetId = key;
    if (!assetId || op?.status !== 'callable' || op.operation !== 'image_detect' ||
        !op.limits.sources.includes('vision_estimate')) throw new Error();
    const target = process.argv[5];
    const body = {
      assetId, source: 'vision_estimate' as const, keypoints: ['中心'],
      ...(target ? { mode: 'target' as const, target } : { mode: 'subject' as const }),
    };
    const result = (await gateway.detect(body, { signal })).data;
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
    const { data } = await gateway.multimodal({ signal });
    const op = data.operations.find((item) => item.operation === 'vision');
    if (
      op?.status !== 'callable' ||
      op.operation !== 'vision' ||
      !op.limits.responseFormats.includes(compare ? 'json_schema' : 'text')
    )
      throw new Error();
    const files = await Promise.all(process.argv.slice(4, 6).map((path) => readFile(path)));
    if (files.length !== 2) throw new Error();
    const content = [];
    for (const file of files) {
      const uploaded = await gateway.upload(new File([new Uint8Array(file)], 'image'), { signal });
      content.push({ type: 'image_asset' as const, assetId: uploaded.data.assetId });
    }
    content.push({
      type: 'text' as const,
      text: compare
        ? '按顺序列出两张图的主要颜色，并概括区别。'
        : '按顺序分别描述两张图的主要内容和颜色。',
    });
    const messages: ChatInput['messages'] = [{ role: 'user', content }];
    if (compare) {
      const response_format: ChatInput['response_format'] = {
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
      const { data } = await gateway.chat({ messages, response_format }, { signal });
      console.log(data.choices[0].message.content);
    } else {
      const first = await gateway.chat({ messages }, { signal });
      const reply = first.data.choices[0].message;
      console.log(reply.content);
      messages.push(reply, { role: 'user', content: '只说明第二张和第一张的区别。' });
      const next = await gateway.chat({ messages }, { signal });
      console.log(next.data.choices[0].message.content);
    }
  } else if (action === 'output' && key) {
    const assetId = process.argv[5];
    const catalog = (await gateway.images({ signal })).data;
    const op = catalog.operations.find(o => o.operation === (assetId ? 'image_edit' : 'image_generate'));
    if (op?.status !== 'callable') console.log('请先检查默认配置，恢复时按原键原请求查找');
    const options = { signal, verify: true, idempotencyKey: key };
    const { data: { jobId } } = assetId
      ? await gateway.edit({ prompt: '山间的晨雾', referenceAssetIds: [assetId], output: { preserveSize: true } }, options)
      : await gateway.generate({ prompt: '山间的晨雾', output: {} }, options);
    console.log(jobId);
    for (;;) {
      const { data, diagnostic, xRequestId, originalRequestId } = await gateway.output(jobId, { signal });
      console.error('request', xRequestId, 'original', originalRequestId);
      if (diagnostic) console.error(diagnostic);
      if (['succeeded', 'failed', 'needs_review'].includes(data.status)) {
        console.log(data.status, data.error, JSON.stringify(data.reports));
        for (const id of data.results) {
          const file = await gateway.content(id, { signal });
          console.log(file.contentType, file.data.length);
        }
        break;
      }
      await wait(500, undefined, { signal });
    }
  } else if (action === 'image' && key) {
    // Save the key and original input before submitting. Reuse both if acceptance is unknown.
    const {
      data: { jobId },
    } = await gateway.generate({ prompt: '山间的晨雾' }, { idempotencyKey: key, signal });
    console.log(jobId);
    for (;;) {
      const { data, diagnostic, xRequestId, originalRequestId } = await gateway.job(jobId, { signal });
      console.error('request', xRequestId, 'original', originalRequestId);
      if (diagnostic) console.error(diagnostic);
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
  } else if (action === 'transcription-job') {
    const [op] = (await gateway.transcriptionJobsCatalog({ signal })).data.operations;
    if (op.status !== 'callable' || !key) throw new Error();
    const file = new File([new Uint8Array(await readFile(key))], 'voice');
    const credential = gateway.createTranscriptionKey();
    try {
      await gateway.submitTranscription(file, credential, undefined, { signal });
    } catch (error) {
      if (!(error instanceof GatewayError) || error.kind === 'invalid' ||
          (error.kind === 'http' && error.details.status! < 500)) throw error;
      // 应答不明，只用原凭据查询。禁止自动重新上传。
    }
    const read = { signal: AbortSignal.timeout(30000 + op.limits.timeoutSeconds * 1000) };
    if (process.argv[5] === 'cancel') await gateway.cancelTranscription(credential, read);
    for (;;) {
      const { data, diagnostic, xRequestId } = await gateway.getTranscription(credential, read);
      console.error('request', xRequestId);
      if (diagnostic) console.error(diagnostic);
      if (data.status !== 'running') {
        console.log(data.requestId, data.status,
          data.status === 'failed' ? data.error.code : data.status === 'succeeded' ? data.result.text.length : 0);
        if (data.status === 'failed') process.exitCode = 1;
        break;
      }
      await wait(500, undefined, read);
    }
  } else if (action === 'transcribe') {
    const [op] = (await gateway.transcriptionCatalog({ signal })).data.operations;
    if (op?.status !== 'callable' || !key) throw new Error();
    const file = new File([new Uint8Array(await readFile(key))], 'voice');
    const { data, xRequestId } = await gateway.transcribeDetailed(file,
      op.limits.diarization === 'required' ? { diarization: true, subtitle: 'srt' }
        : op.limits.subtitles.includes('srt') ? { subtitle: 'srt' } : { language: 'auto' },
      { signal });
    console.log(xRequestId, data.outcome, data.segments?.length ?? 0, 'segments', data.subtitle?.length ?? 0, 'SRT');
  } else if (action === 'alignment') {
    const { operations } = (await gateway.alignmentCatalog({ signal })).data;
    const choice = operations.find(op => op.operation === 'speech_alignment' && op.status === 'callable')
      ?.voices.find(v => v.voice === 'xunanchuan_v3.1' && v.granularities.includes('character') &&
        v.formats.some(f => f.format === 'pcm' && f.sampleRates.includes(24000)));
    if (!choice) throw new Error();
    const { xRequestId, data: { audio, alignment, durationMs } } = await gateway.speechAligned({
      input: '一，二。三，四。', voice: choice.voice, format: 'pcm', sampleRate: 24000,
      speed: 1.2, language: 'zh', emotion: 'happy', alignment: {granularity:'character'},
    }, {signal});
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
    console.log(xRequestId, alignment.source, audio.source, bytes.length / 2, 'samples', durationMs, 'ms');
  } else if (action === 'pcm' || action === 'pcm-stream') {
    const { operations } = (await gateway.speechCatalog({ signal })).data;
    const operation = action === 'pcm' ? 'speech' : 'speech_stream';
    const choice = operations.find(op => op.operation === operation && op.status === 'callable')
      ?.voices.find(v => v.voice === 'xunanchuan_v3.1' &&
        v.formats.some(f => f.format === 'pcm' && f.sampleRates.includes(24000)));
    if (!choice) throw new Error();
    const body = { input: '早上好，今天阳光很好。', voice: choice.voice, language: 'zh',
      emotion: 'happy', format: 'pcm', sampleRate: 24000 } as const;
    const result = action === 'pcm' ? await gateway.speech(body, {signal})
      : await gateway.speechStream(body, {signal});
    let bytes = 0;
    if (Buffer.isBuffer(result.data)) bytes = result.data.length;
    else for await (const part of result.data) {
      if (!bytes) console.log('first', part.length);
      bytes += part.length;
    }
    if (!bytes || bytes % 2 || result.audio?.codec !== 'pcm_s16le' ||
        result.audio.sampleRate !== body.sampleRate) throw new Error();
    console.log(result.xRequestId, result.audio.source, bytes/2, 'samples', bytes*500/body.sampleRate, 'ms');
  } else if (action === 'stream' || action === 'cancel') {
    const audio = await gateway.speechStream({ input: '早上好' }, { signal });
    let bytes = 0;
    for await (const chunk of audio.data) {
      bytes += chunk.length;
      if (action === 'cancel') audio.cancel();
    }
    console.log(audio.contentType, bytes);
  } else if (action === 'asr') {
    const [op] = (await gateway.asrCatalog({ signal })).data.operations;
    if (op.status !== 'callable' || !key) throw new Error();
    console.log(op.limits.notice);
    const pcm = await readFile(key);
    if (pcm.length < 3200 || pcm.length > 960000 || pcm.length % 2) throw new Error();
    const ticket = await gateway.asrTicket({}, { signal, errorDetails: true });
    const code = await gateway.connectAsr(ticket.data, (event, send) => {
      if (event.type === 'ready' || event.type === 'interrupted') {
        if (event.type === 'interrupted') console.log('interrupted', event.turnId);
        send('start');
        for (let i = 0; i < pcm.length; i += 1280) send(pcm.subarray(i, i+1280));
        send('commit');
        if (event.type === 'ready') send('interrupt');
      } else if (event.type === 'caption')
        console.log(event.turnId, event.direction, event.phase, event.update, event.text.length);
      else if (event.type === 'done') send('close');
    }, { signal });
    console.log(code);
  } else if (action === 'captions') {
    const transcription = process.argv[5] ?? 'both';
    const [op] = (await gateway.transcriptCatalog({signal})).data.operations;
    if (op.status !== 'callable' || !key ||
        (transcription !== 'both' && transcription !== 'input' && transcription !== 'output'))
      throw new Error();
    console.log(op.limits.notice);
    const pcm = await readFile(key);
    if (pcm.length < 3200 || pcm.length > 1920000 || pcm.length % 2) throw new Error();
    const ticket = await gateway.transcriptTicket({ transcription }, { signal, errorDetails: true });
    let bytes = 0;
    let again = true;
    const code = await gateway.connectTranscript(ticket.data, (event, send) => {
      if (event.type === 'ready' || (event.type === 'interrupted' && again)) {
        if (event.type === 'interrupted') {
          console.log('interrupted', event.turnId);
          again = false;
        }
        send('start');
        for (let i = 0; i < pcm.length; i += 1280) send(pcm.subarray(i,i+1280));
        send('commit');
        if (again) send('interrupt');
      } else if (event.type === 'audio') bytes += event.data.length;
      else if (event.type === 'caption')
        console.log(event.turnId, event.direction, event.phase, event.update, event.text.length);
      else if (event.type === 'done') send('close');
      else if (event.type === 'interrupted') throw new Error();
    }, {signal});
    console.log(code,bytes);
  } else if (action === 'live') {
    const ticket = await gateway.ticket({ mode: 'manual' }, { signal, errorDetails: true });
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
  if (action === 'design-create') console.error('请用原 ID 执行 design-get 核对，勿自动重建。');
  if (error instanceof GatewayError) {
    const { status, code, requestId, xRequestId, originalRequestId, diagnostic } = error.details;
    if (code === 'PROJECT_MONTHLY_LIMIT')
      console.error('等到北京时间下月或调高月限，月限为 0 时须请管理员调高或解除');
    if (code === 'PROJECT_CONCURRENCY_LIMIT')
      console.error('等在途调用结束或调高并发，并发上限为 0 时须请管理员调高或解除');
    console.error(error.kind, status, code && /^[A-Z_]{1,40}$/.test(code) ? code : 'UNKNOWN');
    for (const id of new Set([xRequestId, requestId, originalRequestId]))
      if (id && /^[a-f\d-]{36}$/i.test(id)) console.error('request', id);
    if (diagnostic) console.error(diagnostic);
  } else console.error(signal.aborted ? 'cancelled' : 'invalid');
  process.exitCode = 1;
}
