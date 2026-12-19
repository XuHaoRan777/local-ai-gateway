import React from 'react';
import { Ellipsis, ImagePlus, LoaderCircle, Sparkles, Undo2, Upload, X } from 'lucide-react';
import { src } from '../../api/studio';
import type { ImageEditorState } from './useImageEditor';

const displayOption = (value: string | number) =>
  value === 'auto' || value === '自动' ? '自适应' : value;

type Props = { editor: ImageEditorState; notify: (msg: string) => void; setup: () => void };
export function ImageEditor({ editor, notify, setup }: Props) {
  const {
    model,
    models,
    values,
    draft,
    patch,
    invalid,
    tooMany,
    changeModel,
    submit,
    busy,
    pendingSend,
  } = editor;
  const { helpers, canUndo, undoPrompt, setHelper, composition, optimize, optimizing } =
    editor.prompt;
  const { refs, max, setPreview, browse, uploading } = editor.references;
  const resolution = model?.defaults.resolution;
  const fields = [
    ['aspectRatio', '尺寸', '预览比例。'],
    ['resolution', '分辨率', resolution ? '默认 ' + displayOption(resolution) + '。' : ''],
    ['count', '数量', '输出张数。'],
  ] as const;
  return (
    <div className="imagePanel">
      <div className="panelHeading">
        <ImagePlus />
        <h2>创作</h2>
      </div>
      <div className="imageForm">
        <div>
          <div className="fieldLine">
            参考图{' '}
            <small>
              {refs.length} / {max}
            </small>
          </div>
          <div className="refTiles">
            {refs.map((x, i) => (
              <div key={i}>
                <button title={'参考图 ' + (i + 1)} onClick={() => setPreview(i)}>
                  <img src={src(x, true)} alt={'参考图 ' + (i + 1)} />
                </button>
                <button
                  className="removeRef"
                  title={'移除参考图 ' + (i + 1)}
                  onClick={() => patch({ referenceAssetIds: refs.filter((_, n) => n !== i) })}
                >
                  <X />
                </button>
              </div>
            ))}
            {(refs.length < max || !max) && (
              <button
                className="addRef"
                aria-label="添加参考图"
                title={max ? '添加参考图，也可拖放或粘贴' : '当前模型不支持参考图'}
                disabled={uploading || !max}
                onClick={() => browse()}
              >
                {uploading ? <LoaderCircle className="spin" /> : <Upload />}
              </button>
            )}
          </div>
          {tooMany && <strong>当前模型最多支持 {max} 张参考图，请移除或换模型。</strong>}
        </div>
        <div className="imageOptions">
          {fields.map(([k, label, description]) => {
            const options = !model
              ? []
              : k === 'count'
                ? Array.from({ length: model.max - model.min + 1 }, (_, n) => n + model.min)
                : model[k];
            return (
              <label key={k}>
                <span className="fieldLine">
                  {label}
                  <small>{description}</small>
                </span>
                <select
                  aria-label={label}
                  value={values[k] ?? ''}
                  disabled={!options.length}
                  onChange={(e) =>
                    patch({ [k]: k === 'count' ? Number(e.target.value) : e.target.value })
                  }
                >
                  {!options.length && (
                    <option value={k === 'count' ? 1 : ''}>{k === 'count' ? 1 : '自动'}</option>
                  )}
                  {options.map((x) => (
                    <option key={x} value={x}>
                      {displayOption(x)}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
        </div>
        <div>
          <div className="promptLine">
            <label htmlFor="imagePrompt">提示词</label>
            <i />
            {canUndo && (
              <button title="撤销" disabled={optimizing} onClick={undoPrompt}>
                <Undo2 />
              </button>
            )}
            <button
              className="optimize"
              disabled={optimizing || !draft.prompt.trim()}
              onClick={optimize}
            >
              {optimizing ? <LoaderCircle className="spin" /> : <Sparkles />}优化提示词
            </button>
            <button
              title="提示词助手"
              aria-label="提示词助手"
              disabled={optimizing}
              onClick={() =>
                helpers.length ? setHelper('帮我写') : notify('请在「设置 → 文本」添加辅助模型')
              }
            >
              <Ellipsis />
            </button>
          </div>
          <textarea
            id="imagePrompt"
            aria-label="提示词"
            maxLength={16000}
            readOnly={optimizing}
            value={draft.prompt}
            placeholder="描述你想生成的画面、主体、风格、构图、光线和限制条件。"
            onChange={(e) => patch({ prompt: e.target.value })}
            onCompositionStart={() => (composition.current = true)}
            onCompositionEnd={() => (composition.current = false)}
            onKeyDown={(e) => {
              if (
                (e.metaKey || e.ctrlKey) &&
                e.key === 'Enter' &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                void submit();
              }
            }}
          />
        </div>
        {!!models.length && !draft.model && !model && (
          <div className="warning">
            暂无可用的{refs.length ? '图生图' : '文生图'}默认模型，请手动选择或在设置中指定。
          </div>
        )}
        {(invalid || (draft.model && !model)) && (
          <div className="warning">
            {invalid ? '参数与当前模型不兼容。' : '所选模型不可用。'}
            <button
              onClick={() =>
                patch({
                  aspectRatio: '',
                  resolution: '',
                  count: 0,
                  model: model ? draft.model : '',
                })
              }
            >
              使用默认参数
            </button>
          </div>
        )}
        <div className="imageSubmit">
          <select
            aria-label="生图模型"
            disabled={!models.length}
            value={draft.model}
            onChange={(e) => changeModel(e.target.value)}
          >
            <option value="">
              {!draft.model && model ? '自动 · ' + model.name : '自动选择模型'}
            </option>
            {draft.model && !model && (
              <option disabled value={draft.model}>
                所选模型不可用
              </option>
            )}
            {models.map((m) => (
              <option key={m.alias} value={m.alias}>
                {m.name}
              </option>
            ))}
          </select>
          {models.length ? (
            <button
              className="generate"
              title="Ctrl + Enter"
              onClick={() => submit()}
              disabled={busy || !!invalid || !!tooMany || !model || !draft.prompt.trim()}
            >
              {pendingSend ? <LoaderCircle className="spin" /> : <ImagePlus />}创建生图任务
            </button>
          ) : (
            <button className="generate" onClick={setup}>
              <ImagePlus />
              前往设置
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
