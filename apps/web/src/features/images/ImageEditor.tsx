import { StudioAsset } from './StudioAsset';
import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  Box,
  ChevronDown,
  Ellipsis,
  ImagePlus,
  LoaderCircle,
  Plus,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { src } from '../../api/studio';
import { ImageParameter } from './ImageParameter';
import type { ImageEditorState } from './useImageEditor';

type Props = { editor: ImageEditorState; notify: (msg: string) => void; setup: () => void };

function Prompt({ editor, notify }: Pick<Props, 'editor' | 'notify'>) {
  const { draft, patch, submit } = editor;
  const input = useRef<HTMLTextAreaElement>(null);
  const [more, setMore] = useState(false);
  function measure() {
    const field = input.current!;
    // Ctrl + End 移到末行时，行框下方仍可能有几像素空白。
    setMore(field.scrollTop + field.clientHeight + 5 < field.scrollHeight);
  }
  useLayoutEffect(measure, [draft.prompt]);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(input.current!);
    return () => observer.disconnect();
  }, []);
  const { helpers, canUndo, undoPrompt, setHelper, composition, optimize, optimizing } =
    editor.prompt;
  return (
    <div className="promptField">
      <div className="fieldLine">
        <label htmlFor="imagePrompt">提示词</label>
        <small>
          {more && '下方还有内容 · '}
          {draft.prompt.length} / 16000
        </small>
      </div>
      <div className="promptBox">
        <textarea
          ref={input}
          onScroll={measure}
          id="imagePrompt"
          aria-label="提示词"
          maxLength={16000}
          readOnly={optimizing}
          value={draft.prompt}
          placeholder="描述你想生成的画面、主体、风格、构图和光线…"
          onChange={(e) => patch({ prompt: e.target.value })}
          onCompositionStart={() => (composition.current = true)}
          onCompositionEnd={() => (composition.current = false)}
          onBlur={() => (composition.current = false)}
          onKeyDown={(e) => {
            if (
              (e.metaKey || e.ctrlKey) &&
              e.key === 'Enter' &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229 &&
              !e.repeat
            ) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <div className="promptLine">
          <button className="ink" disabled={optimizing || !draft.prompt.trim()} onClick={optimize}>
            {optimizing ? <LoaderCircle className="spin" /> : <Sparkles />}优化提示词
          </button>
          {canUndo && (
            <button title="撤销" disabled={optimizing} onClick={undoPrompt}>
              <Undo2 />
            </button>
          )}
          <i />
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
      </div>
    </div>
  );
}

function References({ editor }: Pick<Props, 'editor'>) {
  const { refs, max, setPreview, browse, uploading } = editor.references;
  return (
    <div className="referenceField">
      <div className="refTiles">
        {refs.map((x, i) => (
          <div key={i}>
            <button title={'参考图 ' + (i + 1)} onClick={() => setPreview(i)}>
              <StudioAsset src={src(x, true)} alt={'参考图 ' + (i + 1)} />
            </button>
            <button
              className="removeRef"
              title={'移除参考图 ' + (i + 1)}
              onClick={() => editor.patch({ referenceAssetIds: refs.filter((_, n) => n !== i) })}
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
            {uploading ? <LoaderCircle className="spin" /> : <Plus />}
          </button>
        )}
        <div className="refCaption">
          <b>参考图</b>
          <small>
            {refs.length} / {max}
          </small>
          {!refs.length && (
            <small>{max ? '点击上传，也可拖放或粘贴' : '当前模型不支持参考图'}</small>
          )}
        </div>
      </div>
      {editor.tooMany && (
        <div className="warning" role="alert">
          当前模型最多支持 {max} 张参考图，请移除或换模型。
        </div>
      )}
    </div>
  );
}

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
  const purpose = editor.references.refs.length ? '图生图' : '文生图';
  return (
    <div className="imagePanel">
      <div className="imageForm">
        <div className="fieldLine">
          <h2>创作</h2>
          <small>{purpose}</small>
        </div>
        <Prompt editor={editor} notify={notify} />
        <References editor={editor} />
        <div className="modelField">
          <label htmlFor="imageModel">生图模型</label>
          <div className="modelSelect">
            <Box />
            <select
              id="imageModel"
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
            <ChevronDown />
          </div>
          {!!models.length && !draft.model && !model && (
            <div className="warning" role="alert">
              暂无可用的{purpose}默认模型，请手动选择或在设置中指定。
              <button onClick={setup}>前往设置</button>
            </div>
          )}
          {(invalid || (draft.model && !model)) && (
            <div className="warning" role="alert">
              {invalid ? '参数与当前模型不兼容。' : '所选模型不可用，请重新选择。'}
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
        </div>
        {model && (
          <div className="imageOptions">
            <ImageParameter
              label="尺寸"
              options={model.aspectRatio}
              value={values.aspectRatio}
              choose={(aspectRatio) => patch({ aspectRatio })}
            />
            <ImageParameter
              label="分辨率 / 画质"
              options={model.resolution}
              value={values.resolution}
              choose={(resolution) => patch({ resolution })}
            />
            <ImageParameter
              label="数量"
              options={Array.from({ length: model.max - model.min + 1 }, (_, n) => model.min + n)}
              value={values.count}
              choose={(count) => patch({ count })}
            />
          </div>
        )}
      </div>
      <div className="imageSubmit">
        {models.length ? (
          <button
            className="generate primary"
            title="Ctrl + Enter"
            aria-label="创建生图任务"
            onClick={() => submit()}
            disabled={busy || !!invalid || !!tooMany || !model || !draft.prompt.trim()}
          >
            {pendingSend ? <LoaderCircle className="spin" /> : <ImagePlus />}创建生图任务
            <i />
            <small aria-hidden="true">Ctrl + Enter</small>
          </button>
        ) : (
          <button className="generate primary" onClick={setup}>
            <ImagePlus />
            前往设置
          </button>
        )}
      </div>
    </div>
  );
}
