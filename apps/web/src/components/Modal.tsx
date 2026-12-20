import React, { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';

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
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? 'wide' : ''}
      onCancel={(event) => {
        // React 会把内层 dialog 的取消事件继续交给外层。
        event.stopPropagation();
        close();
      }}
    >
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
