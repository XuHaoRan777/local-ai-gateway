import React from 'react';
import {
  Box,
  Layers,
  Ratio,
  Maximize,
  ImagePlus,
  Sparkles,
  WandSparkles,
  ScanLine,
  Undo2,
  RefreshCw,
  SlidersHorizontal,
  ChevronDown,
  ArrowUp,
} from 'lucide-react';
import { Modal } from '../../components/Modal';
import { src } from '../../api/studio';
import type { ImageEditorState } from './useImageEditor';

type Props = { editor: ImageEditorState; notify: (msg: string) => void; setup: () => void };
export function ImageEditor({ editor, notify, setup }: Props) {
  const { model, models, values, draft, patch, invalid, tooMany, menu, setMenu, submit, pendingSend } =
    editor;
  const { fold } = editor.history;
  const { helpers, canUndo, undoPrompt, setHelper, composition } = editor.prompt;
  const { refs, setPreview, browse, uploading } = editor.references;
  const params = (
    <>
      <label>
        <Box />
        <select
          aria-label="生图模型"
          value={model?.alias || ''}
          onChange={(e) => patch({ model: e.target.value })}
        >
          {!model && (
            <option value="" disabled>
              选择模型
            </option>
          )}
          {models.map((m) => (
            <option key={m.alias} value={m.alias}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {(['aspectRatio', 'resolution', 'count'] as const).map((k, i) => {
        const options = model
          ? k === 'count'
            ? Array.from({ length: model.max - model.min + 1 }, (_, i) => i + model.min)
            : model[k]
          : [];
        if (!options.length) return null;
        const Icon = [Ratio, Maximize, Layers][i];
        return (
          <label key={k}>
            <Icon />
            <select
              aria-label={['比例', '分辨率', '数量'][i]}
              value={values[k] || ''}
              onChange={(e) => patch({ [k]: i === 2 ? Number(e.target.value) : e.target.value })}
            >
              {options.map((x) => (
                <option key={x} value={x}>
                  {x}
                  {k === 'count' ? ' 张' : x === '自动' ? (i ? '分辨率' : '比例') : ''}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </>
  );
  return (
    <>
      {!fold && (
        <div className="editor">
          <div className="write">
            <button className="upload" title="添加参考图" onClick={() => browse()} disabled={uploading}>
              <ImagePlus />
              {uploading ? '上传中' : '参考图'}
            </button>
            <div className="entry">
              {!!refs.length && (
                <div className="refs">
                  {refs.map((x, i) => (
                    <button key={i} title={'参考图 ' + (i + 1)} onClick={() => setPreview(i)}>
                      <img src={src(x, true)} />
                    </button>
                  ))}
                </div>
              )}
              <textarea
                aria-label="提示词"
                rows={2}
                value={draft.prompt}
                placeholder="描述你想创作的画面，或粘贴参考图…"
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
              <div className="assistant">
                {[Sparkles, WandSparkles, ...(helpers.some((x) => x.vision) ? [ScanLine] : [])].map(
                  (Icon, i) => {
                    const type = ['帮我写', '优化提示词', '看图写提示词'][i];
                    return (
                      <button
                        key={i}
                        onClick={() =>
                          helpers.length
                            ? setHelper(type)
                            : notify('请在「设置 → 文本」添加辅助模型，手写提示词可直接生成')
                        }
                      >
                        <Icon />
                        {type}
                      </button>
                    );
                  },
                )}
                {canUndo && (
                  <button title="撤销" onClick={undoPrompt}>
                    <Undo2 />
                    撤销
                  </button>
                )}
              </div>
            </div>
          </div>
          {(invalid || tooMany || (draft.model && !model)) && (
            <div className="warning">
              {tooMany
                ? '当前模型最多支持 ' + model!.maxReferences + ' 张参考图，请移除或换模型。'
                : invalid
                  ? '参数与新模型不兼容。'
                  : '所选模型不可用。'}
              {(invalid || !model) && (
                <button
                  onClick={() =>
                    patch({ aspectRatio: '', resolution: '', count: 0, model: model?.alias || '' })
                  }
                >
                  <RefreshCw />
                  使用默认参数
                </button>
              )}
            </div>
          )}
          <div className="actions">
            {models.length ? (
              <>
                <div className="params">{params}</div>
                <button className="mobile" onClick={() => setMenu(true)}>
                  <SlidersHorizontal />
                  {model?.name || '参数'}
                </button>
              </>
            ) : (
              <button onClick={setup}>
                <Box />
                添加生图模型
                <ChevronDown />
              </button>
            )}
            <i />
            <kbd>Ctrl ↵</kbd>
            <button
              className="primary generate"
              onClick={submit}
              disabled={
                pendingSend || uploading || !!invalid || !!tooMany || (!!model && !draft.prompt.trim())
              }
            >
              {pendingSend ? '提交中' : '生成'}
              <ArrowUp />
            </button>
          </div>
        </div>
      )}
      {menu && (
        <Modal title="生成参数" close={() => setMenu(false)}>
          <div className="params drawer">{params}</div>
          <button className="primary" onClick={() => setMenu(false)}>
            完成
          </button>
        </Modal>
      )}
    </>
  );
}
