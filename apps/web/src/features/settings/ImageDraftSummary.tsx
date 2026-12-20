import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { template } from '@gateway/contracts';
import type { ImageDraft } from './imageConfig';
import { splitEndpoint } from './modelConfig';

type Gap = { label: string; field: string };

export function draftGaps(d: ImageDraft) {
  const { fields, images, refs, poll } = d.t;
  const gaps: Gap[] = [];
  const need = (field: string, label = field) => gaps.push({ label, field });
  try {
    const { route } = splitEndpoint(d.url);
    if (!route) need('url', '请求路径');
  } catch {
    need('url', '完整请求地址');
  }
  if (
    !d.upstream.trim() &&
    (fields.model || [d.url, d.t.editRoute, poll?.route].some((r) => r?.includes('{{model}}'))) &&
    !d.extra.some((p) => p.label === 'model' && p.value.trim()) &&
    !/\/models\/[\w.-]+:/.test(d.url)
  )
    need('upstream', '模型 ID');
  const validPath = (value: string) => template.shape.fields.shape.prompt.safeParse(value).success;
  if (!validPath(fields.prompt)) need('提示词路径');
  if (!template.shape.images.safeParse(images).success) need('图片路径');
  if (poll) {
    if (!poll.route.includes('{{taskId}}') && !(poll.method === 'POST' && poll.bodyPath))
      need('轮询路径', '带任务号的轮询路径');
    if (!validPath(poll.id)) need('任务 ID 路径');
    if (!validPath(poll.status)) need('状态路径');
    if (!poll.done.trim()) need('成功状态');
    if (!poll.failed.trim() || poll.done === poll.failed) need('失败状态');
  }
  if (
    refs.mode !== 'none' &&
    (!validPath(refs.path) || (refs.mode === 'inline' && refs.max > 1 && !refs.path.includes('[]')))
  )
    need('参考图路径或文件字段');
  if (refs.mode === 'none' && refs.max > 0) need('参考图传输方式');
  if (refs.mode === 'inline' && !d.refTemplate.includes('{{base64}}')) need('参考图模板');
  for (const key of ['aspectRatio', 'resolution'] as const) {
    if (!!fields[key] !== !!d[key].length) {
      const name = key === 'resolution' ? '分辨率' : '比例';
      need(name + '路径', name + '路径与选项');
    }
  }
  return gaps;
}

function reveal(button: HTMLButtonElement, field: string) {
  const control = button
    .closest('fieldset')
    ?.querySelector<HTMLElement>('[data-input="' + field + '"]');
  if (!control) return;
  for (let parent = control.parentElement; parent; parent = parent.parentElement)
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block: 'center' });
}

export function ImageDraftSummary({
  draft,
  gaps,
  notice,
}: {
  draft: ImageDraft;
  gaps: Gap[];
  notice: string;
}) {
  const { refs, method, format, images } = draft.t;
  return (
    <div className="draftSummary">
      <div className="draftFacts">
        <span>
          请求
          <b>
            {method} · {format === 'json' ? 'JSON' : '表单上传'}
          </b>
        </span>
        <span>
          本地参考图
          <b>
            {refs.max && refs.mode === 'none'
              ? '传输方式待选'
              : refs.max
                ? (refs.mode === 'inline' ? '内联' : '文件') + ' · 最多 ' + refs.max + ' 张'
                : '未配置'}
          </b>
        </span>
        <span>
          图片路径<b title={images.join('、')}>{images.filter(Boolean).join('、') || '待补充'}</b>
        </span>
      </div>
      {notice && <p role="status">{notice}</p>}
      {refs.mode === 'inline' && refs.path === 'image_urls[]' && (
        <p role="status">
          本地参考图将以 {draft.refTemplate.includes('data:') ? 'Data URL' : 'Base64'} 写入
          image_urls[]，需向厂商验证支持情况。
        </p>
      )}
      {!!gaps.length && (
        <div className="draftGaps" role="status">
          <b>待补充</b>
          {gaps.map(({ field, label }) => (
            <button key={field} onClick={(e) => reveal(e.currentTarget, field)}>
              {label}
              <ArrowUpRight />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
