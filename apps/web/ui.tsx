import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
export async function api(path: string, data?: unknown, method = data ? 'POST' : 'GET', idem?: string) {
  const form = data instanceof FormData;
  const res = await fetch('/studio/' + path, {
    method,
    headers: {
      'X-Studio': '1',
      ...(form || !data ? {} : { 'Content-Type': 'application/json' }),
      ...(idem ? { 'Idempotency-Key': idem } : {}),
    },
    body: form ? data : JSON.stringify(data),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.message || '服务异常');
  return json;
}
export const src = (id: string, thumb = false) =>
  '/studio/assets/' + id + (thumb ? '/thumb' : '/content');
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} onCancel={close}>
      <header>
        <h2>{title}</h2>
        <i />
        <button title="关闭" onClick={close}>
          <X />
        </button>
      </header>
      <section>{children}</section>
    </dialog>
  );
}
export function asData(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = reject;
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(file);
  });
}
export const statuses: Record<string, string> = {
  queued: '等待中',
  submitting: '正在提交',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  needs_review: '待核实',
};
export const pending = (status: string) => ['queued', 'submitting', 'running'].includes(status);
