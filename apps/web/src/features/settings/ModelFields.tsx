import React from 'react';
import { qwenFileProtocol } from '@gateway/contracts/qwen-file';
import { asrProtocol, protocols, specs, type Protocol } from '@gateway/contracts/catalog';
import { omni38 } from '@gateway/contracts/qwen-omni';
import { protocolLabel } from './modelConfig';
import type { useSettingsForm } from './useSettingsForm';

export function ModelFields({
  form,
  hasKey,
}: {
  form: ReturnType<typeof useSettingsForm>;
  hasKey: boolean;
}) {
  const { draft, editing, kind, update, applyProtocol, qwenVoices, requestUrl } = form;
  const asr = draft.protocol === asrProtocol;
  const file = draft.protocol === qwenFileProtocol;
  const live = kind === 'realtime';
  const needsWorkspace =
    live &&
    qwenVoices &&
    draft.upstream.trim() === omni38 &&
    URL.canParse(requestUrl) &&
    /^dashscope(?:-intl|-us)?\.aliyuncs\.com$/.test(new URL(requestUrl).hostname);
  return (
    <div className="fields">
      <label>
        配置名称
        <input
          value={draft.name}
          placeholder="留空使用模型 ID"
          onChange={(e) => update({ name: e.target.value })}
        />
      </label>
      <label>
        协议预设
        <select
          aria-label="协议预设"
          value={draft.protocol}
          onChange={(e) => applyProtocol(e.target.value as Protocol)}
        >
          {protocols
            .filter((x) => specs[x].kind === kind && (!editing || (x === asrProtocol) === asr))
            .map((x) => (
              <option key={x} value={x}>
                {protocolLabel(x)}
              </option>
            ))}
        </select>
      </label>
      <label className="full">
        请求地址
        <input
          spellCheck={false}
          value={draft.url}
          placeholder={asr || file || qwenVoices ? '粘贴工作空间域名或完整地址' : '完整的 HTTPS 接口地址'}
          onBlur={() => {
            if ((asr || file || qwenVoices) && draft.url !== requestUrl) update({ url: requestUrl });
          }}
          onChange={(e) => update({ url: e.target.value })}
        />
      </label>
      <label>
        上游模型 ID
        <input
          readOnly={asr || file}
          value={draft.upstream}
          list={qwenVoices ? 'qwenAudioModels' : undefined}
          placeholder={
            qwenVoices
              ? live
                ? '选择或输入千问实时模型 ID'
                : '选择或输入千问合成模型 ID'
              : '厂商提供的模型名称'
          }
          onChange={(e) => update({ upstream: e.target.value })}
        />
      </label>
      <label>
        API Key
        <input
          type="password"
          autoComplete="new-password"
          disabled={draft.clear}
          value={draft.key}
          placeholder={
            form.anonymous
              ? '留空保持免认证，启用认证请填密钥'
              : hasKey
                ? '留空保留原密钥'
                : '只填密钥，不加 Bearer'
          }
          onChange={(e) => update({ key: e.target.value })}
        />
      </label>
      {file && <p className="full">支持百炼北京或新加坡业务空间。MP3 / WAV 最长 5 分钟，最大 12 MiB。设为默认后，本机程序才能调用。</p>}
      {asr && <p className="full">仅支持百炼北京或新加坡业务空间。请单独填写密钥。启用后可在工作台使用，设为默认后本机程序可调用，可能按音频时长收费。</p>}
      {qwenVoices ? (
        <>
          <datalist id="qwenAudioModels">
            {qwenVoices.models.map((id) => (
              <option key={id} value={id} />
            ))}
          </datalist>
          <label className="full">
            默认音色
            <select
              aria-label="默认音色"
              disabled={!qwenVoices.choices.length}
              value={qwenVoices.chosen}
              onChange={(e) => update({ voices: e.target.value })}
            >
              {!qwenVoices.choices.length && (
                <option value="">
                  {draft.upstream.trim() ? '未匹配到音色，请选择支持的型号' : '请先选择上游模型 ID'}
                </option>
              )}
              {qwenVoices.choices.map((id, i) => (
                <option key={id} value={id}>
                  {qwenVoices.labels[i]}
                </option>
              ))}
            </select>
          </label>
          <p className="full">
            {needsWorkspace
              ? 'Omni 3.8 需要专属域名，请在请求地址粘贴百炼工作空间域名。'
              : qwenVoices.choices.length
                ? '共 ' +
                  qwenVoices.choices.length +
                  (live ? ' 种音色，连接前可以切换。' : ' 种音色，合成时可以切换。')
                : '粘贴工作空间域名后，接口路径和音色会随型号自动匹配。'}
          </p>
        </>
      ) : (
        (kind === 'speech' || live) && (
          <label className="full">
            可用音色 ID · 第一项为默认
            <input
              aria-label="音色列表"
              value={draft.voices}
              onChange={(e) => update({ voices: e.target.value })}
            />
          </label>
        )
      )}
      {(kind === 'text' || kind === 'realtime') && (
        <label className="full">
          {kind === 'text' ? '图像助手系统提示词（不影响独立对话）' : '实时语音系统提示词'}
          <textarea
            rows={2}
            value={draft.system}
            onChange={(e) => update({ system: e.target.value })}
          />
        </label>
      )}
      <div className="full row">
        <label className="check">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => update({ enabled: e.target.checked })}
          />
          启用配置
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.primary}
            onChange={(e) => update({ primary: e.target.checked })}
          />
          {asr ? '设为实时识别默认' : '设为默认'}
        </label>
        {kind === 'text' && (
          <label className="check">
            <input
              type="checkbox"
              checked={draft.vision}
              onChange={(e) => update({ vision: e.target.checked })}
            />
            开启视觉能力
          </label>
        )}
      </div>
      <details className="full">
        <summary>高级设置</summary>
        <div className="fields">
          <label className="full">
            稳定别名
            <input
              disabled={editing}
              value={draft.alias}
              placeholder="留空按模型 ID 自动生成"
              onChange={(e) => update({ alias: e.target.value })}
            />
          </label>
          <label>
            {live ? '每轮回复超时（秒）' : '超时（秒）'}
            <input
              type="number"
              min={1}
              max={600}
              value={draft.timeout}
              onChange={(e) => update({ timeout: Number(e.target.value) })}
            />
          </label>
          <label>
            并发上限
            <input
              type="number"
              min={1}
              max={6}
              value={draft.parallel}
              onChange={(e) => update({ parallel: Number(e.target.value) })}
            />
          </label>
          {kind !== 'realtime' && !asr && !file && (
            <label className="full">
              请求头（JSON）
              <textarea
                spellCheck={false}
                rows={3}
                value={draft.headers}
                onChange={(e) => update({ headers: e.target.value })}
              />
              <p>默认按协议认证。自定义认证请用 {'{{apiKey}}'} 占位。</p>
            </label>
          )}
          {hasKey && (
            <label className="check full">
              <input
                type="checkbox"
                checked={draft.clear}
                onChange={(e) => update({ clear: e.target.checked, key: '' })}
              />
              清除已保存的密钥
            </label>
          )}
        </div>
      </details>
    </div>
  );
}
