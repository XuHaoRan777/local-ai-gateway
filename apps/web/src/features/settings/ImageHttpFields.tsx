import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Template } from '@gateway/contracts';
import { startImage, type ImageDraft, type Pair } from './imageConfig';

function Pairs({
  title,
  labels,
  rows,
  change,
}: {
  title: string;
  labels: [string, string];
  rows: Pair[];
  change: (list: Pair[]) => void;
}) {
  return (
    <div className="pairGroup">
      {rows.map((row, i) => (
        <div className="pairRow" key={i}>
          {(['label', 'value'] as const).map((k, j) => (
            <input
              key={k}
              aria-label={labels[j] + ' ' + (i + 1)}
              placeholder={labels[j]}
              spellCheck={false}
              value={row[k]}
              onChange={(e) =>
                change(
                  rows.map((old, index) => (index === i ? { ...old, [k]: e.target.value } : old)),
                )
              }
            />
          ))}
          <button
            title={'删除' + title + ' ' + (i + 1)}
            onClick={() => change(rows.filter((_, index) => i !== index))}
          >
            <Trash2 />
          </button>
        </div>
      ))}
      <button onClick={() => change([...rows, { label: '', value: '' }])}>
        <Plus />
        添加{title}
      </button>
    </div>
  );
}

type Props = { draft: ImageDraft; update: (patch: Partial<ImageDraft>) => void };
type Part = 'headers' | 'body' | 'response';

export function ImageHttpFields({ draft: d, update }: Props) {
  const t = d.t;
  const set = (patch: Partial<Template>) => update({ t: { ...t, ...patch } });
  const field = (name: keyof Template['fields'], value: string) => {
    const fields = { ...t.fields };
    if (value || name === 'prompt') fields[name] = value;
    else delete fields[name];
    set({ fields });
  };
  function presets(part: Part) {
    return (
      <div className="partPresets">
        套用本节预设{' '}
        {(['OpenAI', 'Gemini'] as const).map((p) => (
          <button
            key={p}
            onClick={() => {
              const next = startImage(p);
              if (part === 'headers') update({ headers: next.headers });
              else if (part === 'body') {
                const { fields, refs, min, max, defaultCount, editRoute } = next.t;
                update({
                  extra: next.extra,
                  aspectRatio: next.aspectRatio,
                  resolution: next.resolution,
                  refTemplate: next.refTemplate,
                  t: { ...t, fields, refs, min, max, defaultCount, editRoute },
                });
              } else set({ images: next.t.images, usage: next.t.usage });
            }}
          >
            {p === 'Gemini' ? 'Google' : p}
          </button>
        ))}
      </div>
    );
  }
  const pendingRefs = t.refs.mode === 'none' && t.refs.max > 0;
  const poll = t.poll;
  const setPoll = (patch: Partial<NonNullable<Template['poll']>>) => {
    if (poll) set({ poll: { ...poll, ...patch } });
  };
  return (
    <>
      <div className="fields">
        <label>
          请求方法
          <select
            value={t.method}
            onChange={(e) => set({ method: e.target.value as Template['method'] })}
          >
            <option>POST</option>
            <option>GET</option>
          </select>
        </label>
        <label>
          请求格式
          <select
            value={t.format}
            onChange={(e) => set({ format: e.target.value as Template['format'] })}
          >
            <option value="json">JSON</option>
            <option value="multipart">multipart/form-data</option>
          </select>
        </label>
      </div>
      <details open>
        <summary>请求头</summary>
        {presets('headers')}
        <p>
          密钥用 <code>{'{{apiKey}}'}</code>{' '}
          占位。填写密钥后，未指定认证头时按协议自动补齐。Content-Type 由网关生成。
        </p>
        <Pairs
          title="请求头"
          labels={['请求头名称', '请求头值']}
          rows={d.headers}
          change={(headers) => update({ headers })}
        />
      </details>
      <details>
        <summary>请求体参数</summary>
        {presets('body')}
        <div className="fields">
          <label>
            提示词路径
            <input
              data-input="提示词路径"
              value={t.fields.prompt}
              onChange={(e) => field('prompt', e.target.value)}
            />
          </label>
          <label>
            模型 ID 路径
            <input
              value={t.fields.model || ''}
              placeholder="仅在地址中使用时留空"
              onChange={(e) => field('model', e.target.value)}
            />
          </label>
        </div>
        <p>选项左边填工作台显示名，右边填发送值。第一行是默认值，null 表示省略该字段。</p>
        {(['aspectRatio', 'resolution'] as const).map((k) => {
          const label = k === 'aspectRatio' ? '比例' : '分辨率';
          return (
            <div className="optionField" key={k}>
              <label>
                {label}路径
                <input
                  data-input={label + '路径'}
                  value={t.fields[k] || ''}
                  placeholder="不传时清空路径和选项"
                  onChange={(e) => field(k, e.target.value)}
                />
              </label>
              <Pairs
                title={label + '选项'}
                labels={[label + '名称', label + '发送值']}
                rows={d[k]}
                change={(rows) => update({ [k]: rows })}
              />
            </div>
          );
        })}
        <label className="check">
          <input
            type="checkbox"
            checked={!!t.fields.count}
            onChange={(e) => {
              const fields = { ...t.fields };
              if (e.target.checked) fields.count = 'n';
              else delete fields.count;
              set({ fields, min: 1, max: 1, defaultCount: 1 });
            }}
          />
          发送生成数量
        </label>
        {t.fields.count !== undefined && (
          <div className="fields">
            <label>
              数量路径
              <input
                value={t.fields.count}
                onChange={(e) => set({ fields: { ...t.fields, count: e.target.value } })}
              />
            </label>
            {(['min', 'max', 'defaultCount'] as const).map((k, i) => (
              <label key={k}>
                {['最少张数', '最多张数', '默认张数'][i]}
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={t[k]}
                  onChange={(e) => set({ [k]: Number(e.target.value) })}
                />
              </label>
            ))}
          </div>
        )}
        <h3>额外参数</h3>
        <p>每行一个固定参数。模型 ID 已由基础配置写入时，无需重复填写。</p>
        <Pairs
          title="额外参数"
          labels={['参数路径', '参数值']}
          rows={d.extra}
          change={(extra) => update({ extra })}
        />
      </details>
      <details>
        <summary>输出映射（可选）</summary>
        <p>按厂商文档分别填写 generate 和 edit 的字段路径与可用组合。留空只做本机检查。请先移除路径冲突的额外参数。</p>
        <label>
          原生输出组合 JSON
          <textarea aria-label="原生输出组合 JSON" rows={8} spellCheck={false} value={d.outputMapping}
            placeholder={'{"generate":{"background":"background","outputFormat":"output_format","combinations":[{"background":"transparent","outputFormat":"png"}]}}'}
            onChange={e => update({ outputMapping: e.target.value })} />
        </label>
      </details>
      <details>
        <summary>参考图</summary>
        <div className="fields">
          <label>
            参考图传输方式
            <select
              data-input="参考图传输方式"
              value={pendingRefs ? '' : t.refs.mode}
              onChange={(e) => {
                const mode = e.target.value as Template['refs']['mode'];
                if (pendingRefs && mode !== 'none') {
                  set({
                    refs: {
                      ...t.refs,
                      mode,
                      template: mode === 'inline' ? t.refs.template : undefined,
                    },
                  });
                  return;
                }
                update({
                  t: {
                    ...t,
                    refs: {
                      mode,
                      path: mode === 'inline' ? 'contents[0].parts[]' : 'image[]',
                      max: mode === 'none' ? 0 : 1,
                    },
                    editRoute: undefined,
                  },
                  refTemplate: '{"inlineData":{"mimeType":"{{mimeType}}","data":"{{base64}}"}}',
                });
              }}
            >
              {pendingRefs && (
                <option value="" disabled>
                  请选择传输方式
                </option>
              )}
              <option value="none">未配置本地参考图</option>
              <option value="inline">内联 Base64</option>
              <option value="multipart">multipart 文件</option>
            </select>
          </label>
          {t.refs.mode !== 'none' && (
            <>
              <label>
                参考图上限
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={t.refs.max}
                  onChange={(e) => set({ refs: { ...t.refs, max: Number(e.target.value) } })}
                />
              </label>
              <label>
                参考图路径或文件字段
                <input
                  data-input="参考图路径或文件字段"
                  value={t.refs.path}
                  onChange={(e) => set({ refs: { ...t.refs, path: e.target.value } })}
                />
              </label>
              <label>
                编辑路径
                <input
                  value={t.editRoute ?? ''}
                  placeholder="留空与生成路径相同"
                  onChange={(e) => set({ editRoute: e.target.value || undefined })}
                />
              </label>
              {t.refs.mode === 'inline' && (
                <label className="full">
                  参考图模板
                  <textarea
                    data-input="参考图模板"
                    value={d.refTemplate}
                    rows={3}
                    onChange={(e) => update({ refTemplate: e.target.value })}
                  />
                </label>
              )}
            </>
          )}
        </div>
      </details>
      <details>
        <summary>返回格式</summary>
        {presets('response')}
        <p>支持 Base64、Data URL 和 HTTPS 图片。每行写一个图片路径。</p>
        <label>
          图片路径
          <textarea
            rows={2}
            data-input="图片路径"
            placeholder="例如 data[].url，每行一个"
            value={t.images.join('\n')}
            onChange={(e) => set({ images: e.target.value.split('\n') })}
          />
        </label>
        <div className="fields">
          {(['total', 'input', 'output', 'images'] as const).map((k, i) => (
            <label key={k}>
              {['总 Token 路径', '输入 Token 路径', '输出 Token 路径', '图片用量路径'][i]}
              <input
                value={t.usage[k] || ''}
                onChange={(e) => {
                  const usage = { ...t.usage };
                  if (e.target.value) usage[k] = e.target.value;
                  else delete usage[k];
                  set({ usage });
                }}
              />
            </label>
          ))}
          <label className="full">
            错误路径
            <input
              value={t.error || ''}
              onChange={(e) => set({ error: e.target.value || undefined })}
            />
          </label>
        </div>
      </details>
      {poll && (
        <details open>
          <summary>轮询配置</summary>
          <p>
            与提交使用同一站点和认证。用 <code>{'{{taskId}}'}</code> 标记任务号，POST
            也可使用任务号写入路径。
          </p>
          <div className="fields">
            <label>
              轮询方法
              <select
                value={poll.method}
                onChange={(e) =>
                  setPoll({ method: e.target.value as Template['method'], bodyPath: undefined })
                }
              >
                <option>GET</option>
                <option>POST</option>
              </select>
            </label>
            {(
              [
                'route',
                'id',
                'status',
                'done',
                'failed',
                'interval',
                'timeout',
                'bodyPath',
              ] as const
            ).map((k, i) => {
              const label = [
                '轮询路径',
                '任务 ID 路径',
                '状态路径',
                '成功状态',
                '失败状态',
                '间隔（毫秒）',
                '轮询超时（秒）',
                '任务号写入路径',
              ][i];
              const numeric = k === 'interval' || k === 'timeout';
              return k === 'bodyPath' && poll.method === 'GET' ? null : (
                <label key={k}>
                  {label}
                  <input
                    type={numeric ? 'number' : 'text'}
                    data-input={label}
                    value={poll[k] ?? ''}
                    onChange={(e) =>
                      setPoll({
                        [k]: numeric
                          ? Number(e.target.value)
                          : k === 'bodyPath'
                            ? e.target.value || undefined
                            : e.target.value,
                      })
                    }
                  />
                </label>
              );
            })}
          </div>
        </details>
      )}
    </>
  );
}
