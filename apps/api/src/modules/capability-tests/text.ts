import { Fault, readTokenUsage, textPlan, type Photo } from '@gateway/ai-core';
import { acquire } from '@api/common/concurrency.ts';
import { metered, reportedTokens } from '../billing/billing.ts';
import { chat, parsePublicChat } from '../chat/chat.service.ts';
import { detect } from '../chat/detection.ts';
import { consumeTextStream } from '../chat/stream.ts';
import type { resolveModel } from '../models/models.service.ts';
import type { Attempt } from './batch.ts';
import { fixtures, photoIds, prompts, structure, tools } from './samples.ts';

type Selection = Awaited<ReturnType<typeof resolveModel>>;

async function stream(test: Attempt, { m, c, key, credentialVersion, route }: Selection) {
  const input = parsePublicChat({
    messages: [{ role: 'user', content: prompts.chat_stream }],
    stream: true,
  });
  const plan = textPlan(c, m, key, input);
  const release = acquire(c);
  let length = 0,
    output = '';
  try {
    const truncated = await metered(
      {
        owner: 'studio',
        request: test.request,
        m,
        c,
        source: 'chat',
        purpose: 'chat_stream',
        test,
        credentialVersion,
        route,
      },
      async (units, progress) => {
        const signal = AbortSignal.any([test.signal, AbortSignal.timeout(c.timeout * 1000)]);
        try {
          return await consumeTextStream(
            plan,
            c.timeout,
            progress,
            signal,
            (raw) => Object.assign(units, reportedTokens(readTokenUsage(raw))),
            async (text) => {
              test.first();
              length += text.length;
              if (output.length < 2000) output += text.slice(0, 2000 - output.length);
            },
            m.protocol === 'Responses',
            key,
          );
        } catch (e) {
          if (test.signal.aborted) throw new Fault('已取消', 499, 'CANCELLED');
          if (e instanceof Fault) throw e;
          throw new Fault('流中断或超时', 502, 'TRANSPORT');
        }
      },
    );
    // length 已有效结束，应正常计量，但不足以证明流输出完整。
    test.finish(
      truncated ? 'failed' : 'passed',
      truncated ? 'INCOMPLETE' : undefined,
      `${truncated ? '输出截断' : '正常结束'} · ${length} 个文本单元`,
    );
    return output;
  } finally {
    release();
  }
}

export async function runText(attempt: Attempt, selection: Selection) {
  const id = attempt.choice.caseId;
  if (id === 'chat_stream') return stream(attempt, selection);
  const data = await fixtures();
  const cancelled = () => attempt.signal.aborted;
  if (id === 'image_detect') {
    const result = await detect(
      attempt.request,
      {
        assetId: photoIds[0],
        source: 'vision_estimate',
        mode: 'target',
        target: '红色方块',
      },
      false,
      cancelled,
      { attempt, selection, sample: data },
    );
    const box = result.objects[0]?.bbox;
    const pass =
      box && box.x <= 80 && box.y <= 60 && box.x + box.width > 80 && box.y + box.height > 60;
    attempt.finish(
      pass ? 'passed' : 'failed',
      pass ? undefined : 'LOCATION',
      box ? `像素框 (${box.x}, ${box.y}) · ${box.width} × ${box.height}` : '未检出样本方块',
    );
    return;
  }
  const text = prompts[id as keyof typeof prompts];
  const photos = new Map<string, Photo>();
  if (attempt.choice.purpose === 'vision') {
    data.images
      .slice(0, id === 'vision' ? 1 : 2)
      .forEach((image, i) =>
        photos.set(photoIds[i], { mime: 'image/png', data: image.toString('base64') }),
      );
  }
  const content = photos.size
    ? [
        ...Array.from(photos.keys(), (assetId) => ({ type: 'image_asset', assetId })),
        { type: 'text', text },
      ]
    : text;
  const raw = {
    messages: [{ role: 'user', content }],
    ...(id === 'chat_tools' ? tools : {}),
    ...(id === 'structured' || id === 'vision_schema'
      ? { response_format: structure(id === 'vision_schema') }
      : {}),
  };
  const response = await chat('studio', attempt.request, raw, false, cancelled, {
    attempt,
    selection,
    photos,
  });
  const { message, finish_reason } = response.choices[0];
  if (finish_reason === 'length') {
    attempt.finish('failed', 'INCOMPLETE', '输出截断');
    return;
  }
  if (id === 'chat_tools') {
    const count = ('tool_calls' in message && message.tool_calls?.length) || 0;
    attempt.finish(
      count ? 'passed' : 'incomplete',
      count ? undefined : 'NO_TOOL',
      `合规工具请求 ${count} 个，未执行`,
    );
    return;
  }
  const answer = message.content ?? '';
  let correct = true;
  if (id === 'vision') correct = /^red[.!。]?$/i.test(answer.trim());
  if (id === 'vision_multi') correct = /^red\s*[,，]\s*blue[.!。]?$/i.test(answer.trim());
  if (id === 'vision_schema') {
    const result = JSON.parse(answer);
    correct =
      result.images[0].color.toLowerCase() === 'red' &&
      result.images[1].color.toLowerCase() === 'blue';
  }
  attempt.finish(
    correct ? 'passed' : 'failed',
    correct ? undefined : 'SAMPLE_MISMATCH',
    photos.size
      ? `${photos.size} 张 · 颜色与顺序${correct ? '匹配' : '不符'}`
      : id === 'structured'
        ? '严格结构终验通过'
        : `正文 ${Array.from(answer).length} 字符`,
  );
  return answer.slice(0, 2000);
}
