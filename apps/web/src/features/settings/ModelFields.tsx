import React from 'react';
import {
  capabilitiesList,
  labels,
  providers,
  protocols,
  specs,
  type Vendor,
  type Protocol,
} from '@gateway/contracts/catalog';
import { protocolLabel, type Form } from './useSettingsForm';

type Props = {
  form: Form;
  field: (
    key: string,
    label: string,
    placeholder?: string,
    type?: string,
    disabled?: boolean,
  ) => React.ReactNode;
  check: (key: string, label: string) => React.ReactNode;
};
export function ModelFields({ form, field, check }: Props) {
  const { draft, editing, update, generated, busy, act } = form;
  const {
    conns,
    kind,
    currentVendor,
    applyProtocol,
    route,
    changeRoute,
    setPreview,
    voices,
    setVoices,
    helper,
    docs,
    setDocs,
    raw,
    setRaw,
    headerText,
    setHeaderText,
  } = form.model;
  return (
    <>
      <label>
        连接
        <select
          value={draft.connection}
          onChange={(e) => {
            const id = e.target.value;
            const vendor: Vendor = conns.find((c) => c.id === id)?.vendor ?? '自定义';
            if (!editing && !draft.upstream) applyProtocol(providers[vendor].protocols[0], id);
            else update({ connection: id });
          }}
        >
          {conns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        协议预设
        <select
          value={draft.protocol}
          onChange={(e) => {
            applyProtocol(e.target.value as Protocol);
          }}
        >
          {capabilitiesList.map((k) => (
            <optgroup key={k} label={labels[k]}>
              {protocols
                .filter((x) => specs[x].kind === k)
                .map((x) => (
                  <option key={x} value={x}>
                    {labels[k]} · {protocolLabel(x)}
                    {currentVendor !== '自定义' && providers[currentVendor].protocols.includes(x)
                      ? ' ✓'
                      : ''}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      {field(
        'upstream',
        '上游模型 ID',
        draft.protocol === 'Gemini' ? '例如 gemini-3.1-flash-image' : '厂商提供的模型名',
      )}
      {draft.protocol === 'Gemini' && (
        <p className="full">
          Nano Banana 请填写对应的 Gemini 模型 ID。不同版本支持的尺寸有差异，可在高级配置调整。
        </p>
      )}
      {currentVendor !== '自定义' && !providers[currentVendor].protocols.includes(draft.protocol) && (
        <p className="warning full">该协议不在当前厂商的推荐列表，请检查认证与路径。</p>
      )}
      {field('alias', '稳定别名', '留空按模型 ID 自动命名', 'text', editing)}
      <label>
        请求路径
        <input
          value={route('route')}
          placeholder="留空使用完整连接地址"
          onChange={(e) => changeRoute('route', e.target.value)}
        />
      </label>
      {(kind === 'speech' || kind === 'realtime') && (
        <label className="full">
          可用音色 ID · 第一项为默认
          <input
            aria-label="音色列表"
            value={voices}
            onChange={(e) => {
              setVoices(e.target.value);
              setPreview('');
            }}
          />
          <p>以逗号分隔。按所选模型实际支持的音色调整。</p>
        </label>
      )}
      {(kind === 'text' || kind === 'realtime') && (
        <>
          <label className="full">
            {kind === 'text' ? '图像助手系统提示词（独立文本调用不附加）' : '实时语音系统提示词'}
            <textarea value={draft.system} onChange={(e) => update({ system: e.target.value })} />
          </label>
          {kind === 'text' && check('vision', '开启视觉能力')}
        </>
      )}
      {draft.protocol === 'OpenAI' && (
        <label className="full">
          编辑路径
          <input
            value={route('editRoute')}
            placeholder="留空使用完整连接地址"
            onChange={(e) => changeRoute('editRoute', e.target.value)}
          />
        </label>
      )}
      {kind === 'image' && helper && (
        <details className="full">
          <summary>根据文档生成配置草稿</summary>
          <p>提交前请清除凭据与隐私数据。将发送给 {helper.name}，可能产生费用。</p>
          <textarea
            value={docs}
            onChange={(e) => setDocs(e.target.value)}
            placeholder="粘贴接口说明、请求和响应示例"
          />
          <button disabled={busy || !docs} onClick={() => act('draft')}>
            生成停用草稿
          </button>
        </details>
      )}
      {kind === 'image' ? (
        <details className="full" open={generated || undefined}>
          <summary>高级配置 · HTTP 模板</summary>
          <p>
            路径从连接地址后追加。选项第一项为默认值，null 省略。认证头仅使用 {'{{apiKey}}'}
            。仅支持本地文件或内联参考图，无法提供公网图片链接。
          </p>
          <textarea
            className="code"
            spellCheck={false}
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              setPreview('');
            }}
          />
        </details>
      ) : (
        kind !== 'realtime' && (
          <details className="full">
            <summary>自定义请求头</summary>
            <p>填写一个 JSON 对象，密钥请用 {'{{apiKey}}'} 占位符。</p>
            <textarea
              value={headerText}
              onChange={(e) => {
                setHeaderText(e.target.value);
                setPreview('');
              }}
            />
          </details>
        )
      )}
    </>
  );
}
