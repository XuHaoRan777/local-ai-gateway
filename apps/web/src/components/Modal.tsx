import React, { useEffect, useRef } from 'react';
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
