import React, { useEffect, useState } from 'react';
import {
  Copy,
  Plus,
  Trash2,
  FlaskConical,
  Pencil,
  Radio,
  Star,
  Sparkles,
  ImagePlus,
} from 'lucide-react';
import { api } from '../../api/studio';
import { isImage, type Model } from '@gateway/contracts';
import { asrProtocol, kindOf, labels, type Capability } from '@gateway/contracts/catalog';
import type { TranscriptionCheck } from '@gateway/contracts/operations';
import type { PurposeDefault } from '@gateway/contracts/purposes';
import { forCategory, followers, PurposeDefaults } from './PurposeDefaults';
import { CheckResults, CheckDialog, recognitionGuide } from './TranscriptionChecks';
import { ModelDialog } from './SettingsDialog';
import { ImageSetupDialog } from './ImageSetupDialog';
import { enabled, modelUrl, protocolLabel, shownProtocol, snapshot, type SavedModel } from './modelConfig';
import './settings.css';
import { ProjectSettings } from './Access';
import { CapabilityTests } from './capability-tests/CapabilityTests';

export function Settings({
  kind,
  refresh,
  notify,
  tryModel,
}: {
  kind: Capability;
  refresh: () => void;
  notify: (s: string) => void;
  tryModel: (m: Model) => void;
}) {
  const [settings, setSettings] = useState<{
    models: SavedModel[];
    transcriptionChecks: TranscriptionCheck[];
    purposeDefaults: PurposeDefault[];
  }>();
  const [testing, setTesting] = useState<{
    row: SavedModel;
    targetRef: string;
  }>();
  const [dialog, show] = useState<{
    row?: SavedModel;
    copy?: boolean;
    startAI?: boolean;
  }>();
  const [busy, working] = useState(false);
  const [tests, showTests] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    setError('');
    try {
      setSettings(await api('settings'));
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const close = () => show(undefined);
  async function saved(generated = false) {
    close();
    await load();
    refresh();
    notify(generated ? '已保存停用草稿。启用后可测试，外部调用还需设置默认。' : '已保存');
  }
  async function remove(id: string) {
    if (!confirm('删除这个模型和它独用的密钥？已生成的作品会保留。')) return;
    try {
      await api('models/' + encodeURIComponent(id), undefined, 'DELETE');
      await load();
      refresh();
    } catch (e: any) {
      notify(e.message);
    }
  }
  async function update(row: SavedModel, action: 'toggle' | 'primary' | 'editPrimary') {
    const previous = snapshot(row);
    const next = action === 'toggle' ? !enabled(row) : enabled(row);
    working(true);
    try {
      await api(
        'models',
        {
          model: {
            ...previous.model,
            enabled: next,
            ...(action === 'toggle' ? {} : { [action]: true }),
          },
          connection: { ...previous.connection, enabled: next },
          previous,
        },
        'PUT',
      );
      await load();
      refresh();
      notify(action !== 'toggle' ? '已设为默认模型' : next ? '已启用模型' : '已停用模型');
    } catch (e: any) {
      notify(e.message);
    } finally {
      working(false);
    }
  }
  async function check(alias: string) {
    if (!confirm('仅向模型地址发送不含密钥或正文的 HEAD 请求，检查网络连通性。继续？')) return;
    try {
      const r = await api('connect', { alias });
      notify('已收到 HEAD ' + r.status + ' · 未验证密钥或模型');
    } catch (e: any) {
      notify(e.message);
    }
  }
  async function test(m: Model) {
    if (
      !confirm(
        '将发送固定文本「一只蓝色纸船」至已保存的模型，按默认数量真实生图并保留任务。可能产生费用，继续？',
      )
    )
      return;
    try {
      await api(
        'images/generations',
        { model: m.alias, prompt: '一只蓝色纸船' },
        'POST',
        crypto.randomUUID(),
      );
      notify('已提交测试，请在「历史 → 图像 → 任务记录」查看结果');
      refresh();
    } catch (e: any) {
      notify(e.message);
    }
  }

  if (error)
    return (
      <main className="page" role="alert">
        {error} <button onClick={load}>重试</button>
      </main>
    );
  if (!settings)
    return (
      <main className="page" role="status">
        正在加载模型…
      </main>
    );
  const { models, transcriptionChecks } = settings;
  const entries = forCategory(kind, settings.purposeDefaults ?? []);
  const recognition = kind === 'transcription';
  const rows = models
    .filter((m) => kindOf(m) === kind)
    .sort((a, b) => Number(b.primary || !!b.editPrimary) - Number(a.primary || !!a.editPrimary));
  const missing =
    kind === 'image'
      ? [
          !rows.some((m) => m.primary && enabled(m)) && '文生图',
          !rows.some((m) => m.editPrimary && enabled(m)) && '图生图',
        ]
          .filter(Boolean)
          .join('、')
      : !rows.some((m) => m.primary && enabled(m)) && labels[kind];
  const helpers = models
    .filter((m) => enabled(m) && kindOf(m) === 'text')
    .sort((a, b) => Number(b.primary) - Number(a.primary));
  return (
    <main className="page modelSettings">
      <div className="pageHead">
        <h1>{labels[kind]}模型</h1>
        <i />
        <ProjectSettings />
        <button onClick={() => showTests(true)}><FlaskConical />能力测试</button>
        {kind === 'image' && (
          <button onClick={() => show({ startAI: true })}>
            <Sparkles />
            从文档添加
          </button>
        )}
        <button className="primary" onClick={() => show({})}>
          <Plus />
          新增{labels[kind]}模型
        </button>
      </div>
      {recognition ? (
        <p className="recognitionGuide" role="status">
          文件识别 · {recognitionGuide(rows.filter(m => m.protocol !== asrProtocol), transcriptionChecks)}
          <br />实时识别 · {rows.some(m => m.protocol === asrProtocol && m.primary && enabled(m))
            ? '已有独立默认模型。' : '选择 Qwen ASR Realtime 单独配置，启用后可试用，公共调用需设为默认。'}
        </p>
      ) : (
        rows.length > 0 &&
        missing && (
          <p className="modelNotice" role="status">
            {missing}{kind === 'image' ? '接口暂无可用模型' : '暂无可用基础默认'}。请启用默认配置，或将已启用的配置设为默认。
          </p>
        )
      )}
      {!!entries.length && <PurposeDefaults entries={entries} models={models} reload={load} />}
      <div className="modelTable">
        <table
          className={recognition ? 'recognitionTable' : undefined}
          aria-label={labels[kind] + '模型配置'}
        >
          <thead>
            <tr>
              <th scope="col">配置名称</th>
              <th scope="col">协议与请求地址</th>
              {recognition && (
                <th scope="col" className="checkColumn">
                  试转写结果
                </th>
              )}
              <th scope="col" className="modelState">
                状态
              </th>
              <th scope="col" className="modelDefault">
                外部调用
              </th>
              <th scope="col" className={kind === 'image' ? 'imageActions' : 'modelActions'}>
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            {!rows.length && (
              <tr>
                <td className="modelEmpty" colSpan={recognition ? 6 : 5}>
                  暂无{labels[kind]}模型
                </td>
              </tr>
            )}
            {rows.map((m) => {
              const asr = m.protocol === asrProtocol;
              const image = isImage(m);
              const url = modelUrl(m);
              const on = enabled(m);
              const checks = recognition
                ? transcriptionChecks.filter((check) => check.alias === m.alias)
                : [];
              const unavailable = recognition && !asr && on && !checks.length;
              return (
                <tr
                  key={m.alias}
                  className={(m.primary || m.editPrimary) && on ? 'isDefault' : undefined}
                >
                  <th scope="row">
                    <h2 title={m.name}>{m.name}</h2>
                    <small title={m.alias}>{m.alias}</small>
                  </th>
                  <td>
                    <div
                      className="modelProtocol"
                      title={protocolLabel(shownProtocol(m)) + ' · ' + m.upstream}
                    >
                      {protocolLabel(shownProtocol(m))}
                      {image && (m.template.poll ? ' · 轮询' : ' · 同步')}
                    </div>
                    <small title={url}>{url}</small>
                  </td>
                  {recognition && (
                    <td>
                      {asr ? '实时字幕' : unavailable ? <small>请核对协议与密钥</small>
                        : <CheckResults checks={checks} />}
                    </td>
                  )}
                  <td>
                    <button
                      className="enableModel"
                      role="switch"
                      aria-checked={on}
                      aria-label={'启用 ' + m.name}
                      disabled={busy}
                      onClick={() => update(m, 'toggle')}
                    >
                      <b />
                      {on ? '已启用' : '已停用'}
                    </button>
                  </td>
                  <td>
                    {image ? (
                      <div className="imageDefaults">
                        {(['primary', 'editPrimary'] as const).map((role) => {
                          const title = role === 'primary' ? '文生图' : '图生图';
                          const supported = role === 'primary' || m.template.refs.max > 0;
                          return (
                            <button
                              key={role}
                              className={m[role] ? 'defaultMark' : 'makeDefault'}
                              aria-pressed={!!m[role]}
                              aria-label={m[role] ? title + '默认' : '设为' + title + '默认'}
                              title={
                                !supported
                                  ? '此配置未设置本地参考图'
                                  : m[role]
                                    ? title + (on ? '默认' : '默认已停用')
                                    : '设为' + title + '默认'
                              }
                              disabled={busy || !on || !supported || !!m[role]}
                              onClick={() => update(m, role)}
                            >
                              <Star />
                              {title}
                            </button>
                          );
                        })}
                      </div>
                    ) : m.primary ? (
                      <span className="defaultMark">
                        <Star />
                        {unavailable ? '默认不可用' : on ? asr ? '实时默认' : '当前默认' : '默认已停用'}
                      </span>
                    ) : (
                      <button
                        className="makeDefault"
                        disabled={busy || !on || unavailable}
                        onClick={() => update(m, 'primary')}
                      >
                        <Star />
                        设为默认
                      </button>
                    )}
                  </td>
                  <td>
                    <div className="row modelButtons">
                      {recognition && !asr && (
                        <button
                          className="tryModel"
                          disabled={busy || !on || !checks[0]?.targetRef}
                          onClick={() =>
                            setTesting({
                              row: m,
                              targetRef: checks[0].targetRef,
                            })
                          }
                        >
                          <FlaskConical />
                          试转写
                        </button>
                      )}
                      <button
                        title={image ? '仅测试文生图，可能产生费用' : undefined}
                        className="tryModel"
                        disabled={!on || busy || unavailable}
                        onClick={() => (image ? test(m) : tryModel(m))}
                      >
                        {!recognition && <FlaskConical />}
                        {image ? '测试生图' : '试用'}
                      </button>
                      {image && m.template.refs.max > 0 && (
                        <button
                          title="试用图生图（打开工作台）"
                          aria-label="试用图生图（打开工作台）"
                          disabled={!on || busy}
                          onClick={() => tryModel(m)}
                        >
                          <ImagePlus />
                        </button>
                      )}
                      {image && (
                        <button title="测连通" aria-label="测连通" onClick={() => check(m.alias)}>
                          <Radio />
                        </button>
                      )}
                      <button
                        title="编辑"
                        aria-label="编辑"
                        disabled={busy}
                        onClick={() => show({ row: m })}
                      >
                        <Pencil />
                      </button>
                      <button
                        title="复制非敏感配置"
                        aria-label="复制非敏感配置"
                        onClick={() => show({ row: m, copy: true })}
                      >
                        <Copy />
                      </button>
                      <button
                        title="删除"
                        aria-label="删除"
                        disabled={busy}
                        onClick={() => remove(m.alias)}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {tests && <CapabilityTests kind={kind} close={() => showTests(false)} />}
      {testing && recognition && (
        <CheckDialog
          {...testing}
          notify={notify}
          close={() => {
            setTesting(undefined);
            void load();
          }}
        />
      )}
      {dialog && kind === 'image' && (
        <ImageSetupDialog
          existing={dialog.row ? { ...snapshot(dialog.row), copy: !!dialog.copy } : undefined}
          models={models}
          first={!models.some(isImage)}
          hasKey={!!dialog.row?.endpoint.mask && !dialog.copy}
          helpers={helpers}
          startAI={dialog.startAI}
          close={close}
          saved={saved}
        />
      )}
      {dialog && kind !== 'image' && (
        <ModelDialog
          following={followers(entries)}
          row={dialog.row}
          copy={dialog.copy}
          kind={kind}
          models={models}
          saved={saved}
          close={close}
        />
      )}
    </main>
  );
}
