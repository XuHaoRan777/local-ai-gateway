import { useEffect, useState, useRef } from 'react';
import { hasLocalCredential } from '@gateway/contracts/projects';
import { isolated } from '../../api/access';
import { api } from '../../api/studio';
import type { Cap, Job } from '@gateway/contracts';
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
  if (isolated()) return blank;
  try {
    const saved = JSON.parse(localStorage.getItem('draft') || '{}');
    if (hasLocalCredential(JSON.stringify(saved))) {
      localStorage.removeItem('draft');
      return blank;
    }
    return { ...blank, ...saved };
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
    [optimizing, setOptimizing] = useState(false),
    [preview, setPreview] = useState(-1),
    [helper, setHelper] = useState(''),
    [undo, setUndo] = useState<Partial<typeof blank>>(),
    [pendingSend, setPendingSend] = useState(false),
    [uploading, setUploading] = useState(false);
  const file = useRef<HTMLInputElement>(null),
    replace = useRef(-1),
    lock = useRef(false),
    last = useRef({ key: '', payload: '' }),
    composition = useRef(false);
  const { models, helpers } = configs,
    refs = draft.referenceAssetIds;
  const textDefault = models.find((x) => x.primary);
  const editDefault = models.find((x) => x.editPrimary);
  const automatic = refs.length ? editDefault : textDefault;
  const model = draft.model ? models.find((x) => x.alias === draft.model) : automatic;
  const max = (draft.model ? model : editDefault)?.maxReferences ?? 8;
  function patch(v: Partial<typeof blank>) {
    setDraft((d) => ({ ...d, ...v }));
  }
  useEffect(() => {
    if (isolated()) return;
    const saved = JSON.stringify(draft);
    if (!hasLocalCredential(saved)) localStorage.setItem('draft', saved);
  }, [draft]);
  const values = {
    aspectRatio: draft.aspectRatio || model?.defaults.aspectRatio,
    resolution: draft.resolution || model?.defaults.resolution,
    count: draft.count || model?.defaultCount || 1,
  };
  function changeModel(alias: string, selected?: Cap) {
    // 列表刚启用模型时，工作台目录可能还在刷新。
    const next = alias ? (selected ?? models.find((m) => m.alias === alias)) : automatic;
    if (!next) {
      if (!alias) patch({ model: '', aspectRatio: '', resolution: '', count: 0 });
      return;
    }
    patch({
      model: alias,
      aspectRatio: next.aspectRatio.includes(draft.aspectRatio) ? draft.aspectRatio : '',
      resolution: next.resolution.includes(draft.resolution) ? draft.resolution : '',
      count: draft.count >= next.min && draft.count <= next.max ? draft.count : 0,
    });
  }
  const invalid =
    model &&
    ((values.aspectRatio && !model.aspectRatio.includes(values.aspectRatio)) ||
      (values.resolution && !model.resolution.includes(values.resolution)) ||
      !Number.isInteger(values.count) ||
      values.count > model.max ||
      values.count < model.min);
  const tooMany = model && refs.length > model.maxReferences;
  const busy = pendingSend || optimizing || uploading || workspace.active || workspace.restoring;
  async function submit(retry?: Job) {
    if (lock.current || composition.current || busy) return;
    if (retry && retry.status !== 'failed') return;
    if (!retry && !model) {
      if (!models.length) setup();
      else notify('请选择生图模型');
      return;
    }
    if (!retry && (invalid || tooMany || !draft.prompt.trim()))
      return notify('请检查参数并填写提示词');
    lock.current = true;
    setPendingSend(true);
    const payload = retry
      ? retry.params
      : {
          ...draft,
          ...values,
          model: model!.alias,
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
    if (at < 0 && files.length + refs.length > max)
      return notify('当前模型最多支持 ' + max + ' 张参考图');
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
    notify('已复用提示词与参数');
  }
  async function remove(id: string) {
    if (!confirm('删除这张作品？被其他任务引用的文件会保留。')) return;
    try {
      const r = await api('assets/' + id, undefined, 'DELETE');
      if (!r.retained) patch({ referenceAssetIds: refs.filter((x) => x !== id) });
      await reload();
      notify(r.retained ? '作品已移除，文件仍被引用' : '已删除');
      return true;
    } catch (e: any) {
      notify(e.message);
    }
  }
  async function optimize() {
    const helper = helpers.find((x) => x.primary) || helpers[0];
    if (!helper) return notify('请在「设置 → 文本」添加辅助模型');
    if (optimizing || !draft.prompt.trim()) return;
    setOptimizing(true);
    try {
      const result = await api('assist', {
        alias: helper.alias,
        mode: '优化提示词',
        text: draft.prompt,
        images: [],
      });
      applySuggestion(result.text, draft.prompt);
    } catch (e: any) {
      notify(e.message);
    } finally {
      setOptimizing(false);
    }
  }
  function add(id: string) {
    if (refs.length >= max) return notify('当前模型最多支持 ' + max + ' 张参考图');
    patch({ referenceAssetIds: [...refs, id] });
    notify('已添加参考图');
  }
  function applySuggestion(prompt: string, original: string) {
    if (!prompt.trim() || prompt.length > 16000) return notify('请使用 1 到 16000 字的提示词');
    setUndo({ prompt: draft.prompt, originalPrompt: draft.originalPrompt });
    patch({ prompt, originalPrompt: draft.originalPrompt || original });
    setHelper('');
  }
  function undoPrompt() {
    if (undo) patch(undo);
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
    busy,
    invalid,
    tooMany,
    changeModel,
    remove,
    reuse,
    prompt: {
      optimize,
      optimizing,
      helpers,
      helper,
      setHelper,
      composition,
      canUndo: !!undo,
      undoPrompt,
      applySuggestion,
    },
    references: {
      max,
      refs,
      upload,
      uploading,
      add,
      file,
      replace,
      browse,
      reorder,
      preview,
      setPreview,
    },
  };
}
