import { useEffect, useState, useRef } from 'react';
import { api } from '../../api/studio';
import type { Job } from '@gateway/contracts';
import type { Workspace } from '../../hooks/useWorkspace';

const blank = {
  prompt: '',
  originalPrompt: '',
  model: '',
  referenceAssetIds: [] as string[],
  aspectRatio: '',
  resolution: '',
  count: 0,
};
const read = () => {
  try {
    return { ...blank, ...JSON.parse(localStorage.getItem('draft') || '{}') };
  } catch {
    return blank;
  }
};
export type ImageEditorState = ReturnType<typeof useImageEditor>;

export function useImageEditor(
  workspace: Workspace,
  active: boolean,
  notify: (msg: string) => void,
  setup: () => void,
) {
  const { configs, select, reload } = workspace;
  const [draft, setDraft] = useState<typeof blank>(read),
    [status, setStatus] = useState(''),
    [strip, setStrip] = useState(true),
    [menu, setMenu] = useState(false),
    [fold, setFold] = useState(false),
    [preview, setPreview] = useState(-1),
    [helper, setHelper] = useState(''),
    [undo, setUndo] = useState<typeof blank>(),
    [pendingSend, setPendingSend] = useState(false),
    [uploading, setUploading] = useState(false);
  const file = useRef<HTMLInputElement>(null),
    replace = useRef(-1),
    lock = useRef(false),
    last = useRef({ key: '', payload: '' }),
    composition = useRef(false);
  const { models, helpers } = configs,
    refs = draft.referenceAssetIds;
  const model =
    models.find((x) => x.alias === draft.model) ||
    (!draft.model ? models.find((x) => x.primary) || models[0] : undefined);
  function patch(v: Partial<typeof blank>) {
    setDraft((d) => ({ ...d, ...v }));
  }
  useEffect(() => {
    localStorage.setItem('draft', JSON.stringify(draft));
  }, [draft]);
  const values = {
    aspectRatio: draft.aspectRatio || model?.defaults.aspectRatio,
    resolution: draft.resolution || model?.defaults.resolution,
    count: draft.count || model?.defaultCount || 1,
  };
  const invalid =
    model &&
    ((values.aspectRatio && !model.aspectRatio.includes(values.aspectRatio)) ||
      (values.resolution && !model.resolution.includes(values.resolution)) ||
      values.count > model.max ||
      values.count < model.min);
  const tooMany = model && refs.length > model.maxReferences;
  async function submit() {
    if (lock.current || composition.current || uploading) return;
    if (!model) {
      if (!models.length) setup();
      else setMenu(true);
      return;
    }
    if (invalid || tooMany || !draft.prompt.trim()) return notify('请检查参数并填写提示词');
    lock.current = true;
    setPendingSend(true);
    const payload = {
      ...draft,
      ...values,
      model: model.alias,
      operation: refs.length ? 'edit' : 'generate',
      originalPrompt: draft.originalPrompt || draft.prompt,
    };
    const serialized = JSON.stringify(payload);
    if (last.current.payload !== serialized)
      last.current = { key: crypto.randomUUID(), payload: serialized };
    try {
      const { jobId } = await api('images/generations', payload, 'POST', last.current.key);
      last.current.payload = '';
      select(jobId);
      setStrip(true);
      await reload();
    } catch (e: any) {
      notify(e.message);
    } finally {
      setTimeout(() => {
        lock.current = false;
        setPendingSend(false);
      }, 600);
    }
  }
  async function upload(files: File[], at = -1) {
    if (!files.length || uploading) return;
    if (files.length + refs.length - (at >= 0 ? 1 : 0) > 8) return notify('最多 8 张参考图');
    setUploading(true);
    try {
      for (const f of files) {
        if (f.size > 12582912) throw new Error('每张图片最多 12 MB');
        const form = new FormData();
        form.append('file', f);
        const r = await api('assets', form);
        setDraft((d) => {
          const arr = d.referenceAssetIds.slice();
          if (at >= 0) arr[at] = r.assetId;
          else arr.push(r.assetId);
          return { ...d, referenceAssetIds: arr };
        });
      }
      setPreview(-1);
      setFold(false);
    } catch (e: any) {
      notify(e.message);
    } finally {
      setUploading(false);
    }
  }
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (!active || document.querySelector('dialog[open]')) return;
      const fs = Array.from(e.clipboardData?.files || []);
      if (fs.length) {
        e.preventDefault();
        void upload(fs);
      }
    }
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  });
  function browse(i = -1) {
    replace.current = i;
    file.current?.click();
  }
  function reorder(n: number) {
    const arr = refs.slice();
    arr.splice(preview + n, 0, ...arr.splice(preview, 1));
    patch({ referenceAssetIds: arr });
    setPreview(preview + n);
  }
  function reuse(j: Job) {
    setUndo(draft);
    setDraft({ ...blank, ...j.params });
    setFold(false);
    notify('已复用提示词与参数');
  }
  async function remove(id: string) {
    if (!confirm('删除这张作品？被其他任务引用的文件会保留。')) return;
    try {
      const r = await api('assets/' + id, undefined, 'DELETE');
      if (!r.retained) patch({ referenceAssetIds: refs.filter((x) => x !== id) });
      select('');
      await reload();
      notify(r.retained ? '作品已移除，文件仍被引用' : '已删除');
    } catch (e: any) {
      notify(e.message);
    }
  }
  function acceptPrompt(s: string) {
    if (s.length > 16000) {
      notify('文本超过提示词长度上限，请选取部分内容');
      return false;
    }
    if (draft.prompt && !confirm('将替换当前图像提示词，可撤销。继续？')) return false;
    setUndo(draft);
    patch({ prompt: s, originalPrompt: '' });
    setFold(false);
    return true;
  }
  function add(id: string) {
    if (refs.length >= 8) return notify('最多 8 张');
    patch({ referenceAssetIds: [...refs, id] });
    setFold(false);
    notify('已添加参考图');
  }
  function applySuggestion(prompt: string, original: string) {
    setUndo(draft);
    patch({ prompt, originalPrompt: draft.originalPrompt || original });
    setHelper('');
  }
  function undoPrompt() {
    if (undo) setDraft(undo);
    setUndo(undefined);
  }
  return {
    models,
    model,
    values,
    draft,
    patch,
    submit,
    pendingSend,
    invalid,
    tooMany,
    menu,
    setMenu,
    remove,
    reuse,
    acceptPrompt,
    history: { status, setStatus, strip, setStrip, fold, setFold },
    prompt: { helpers, helper, setHelper, composition, canUndo: !!undo, undoPrompt, applySuggestion },
    references: { refs, upload, uploading, add, file, replace, browse, reorder, preview, setPreview },
  };
}
