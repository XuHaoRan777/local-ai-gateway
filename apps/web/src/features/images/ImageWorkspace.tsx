import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { src } from '../../api/studio';
import type { Workspace } from '../../hooks/useWorkspace';
import { Canvas } from './Canvas';
import { Helper } from './Helper';
import { ImageEditor } from './ImageEditor';
import { JobHistory } from './JobHistory';
import type { ImageEditorState } from './useImageEditor';

type Props = {
  active: boolean;
  workspace: Workspace;
  editor: ImageEditorState;
  notify: (msg: string) => void;
  setup: () => void;
};
export function ImageWorkspace({ active, workspace, editor, notify, setup }: Props) {
  const [over, setOver] = useState(false);
  if (!active) return null;
  const { job, index, choose } = workspace;
  const { models, draft, patch, remove, reuse } = editor;
  const { helpers, helper, setHelper, applySuggestion } = editor.prompt;
  const { refs, upload, add, file, replace, browse, reorder, preview, setPreview } = editor.references;
  return (
    <main
      className={'workspace' + (over ? ' over' : '')}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void upload(Array.from(e.dataTransfer.files));
      }}
    >
      <Canvas
        key={job?.jobId || 'empty'}
        job={job}
        index={index}
        choose={choose}
        configured={!!models.length}
        setup={setup}
        reuse={reuse}
        remove={remove}
        notify={notify}
        add={add}
      />
      <div className="dock">
        <JobHistory workspace={workspace} controls={editor.history} />
        <ImageEditor editor={editor} notify={notify} setup={setup} />
      </div>
      <input
        hidden
        type="file"
        ref={file}
        multiple={preview < 0}
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          void upload(Array.from(e.target.files || []), replace.current);
          e.target.value = '';
        }}
      />
      {refs[preview] && (
        <Modal title={'参考图 ' + (preview + 1)} close={() => setPreview(-1)}>
          <img className="preview" src={src(refs[preview])} />
          <footer>
            <button disabled={!preview} onClick={() => reorder(-1)}>
              <ChevronLeft />
              前移
            </button>
            <button disabled={preview === refs.length - 1} onClick={() => reorder(1)}>
              后移
              <ChevronRight />
            </button>
            <i />
            <button onClick={() => browse(preview)}>替换</button>
            <button
              onClick={() => {
                patch({ referenceAssetIds: refs.filter((_, i) => i !== preview) });
                setPreview(-1);
              }}
            >
              <X />
              移除
            </button>
          </footer>
        </Modal>
      )}
      {helper && (
        <Helper
          helpers={helper === '看图写提示词' ? helpers.filter((x) => x.vision) : helpers}
          initial={helper}
          prompt={draft.prompt}
          refs={refs}
          close={() => setHelper('')}
          useText={applySuggestion}
        />
      )}
    </main>
  );
}
