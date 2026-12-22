import { StudioAsset } from './StudioAsset';
import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, Plus, Scan } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { src } from '../../api/studio';
import './imageViewer.css';

export type ImageNavigation = {
  index: number;
  count: number;
  more?: boolean;
  loading?: boolean;
  failed?: boolean;
  step: (direction: -1 | 1) => void;
};

// 切图会替换获得焦点的元素，只在最上层看图窗口监听方向键。
export function useImageKeys(nav?: ImageNavigation) {
  useEffect(() => {
    if (!nav || nav.loading || (nav.count < 2 && !nav.more)) return;
    function turn(e: KeyboardEvent) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      nav!.step(e.key === 'ArrowLeft' ? -1 : 1);
    }
    window.addEventListener('keydown', turn);
    return () => window.removeEventListener('keydown', turn);
  }, [nav]);
}

export function ImageSteps({ nav }: { nav?: ImageNavigation }) {
  if (!nav || (nav.count < 2 && !nav.more)) return null;
  return (
    <>
      <button title="上一张" disabled={nav.loading} onClick={() => nav.step(-1)}>
        <ChevronLeft />
      </button>
      <span aria-live="polite">
        {nav.loading
          ? '加载中…'
          : nav.failed
            ? '加载失败，请重试'
            : (nav.index + 1) + ' / ' + nav.count + (nav.more ? '+' : '')}
      </span>
      <button title="下一张" disabled={nav.loading} onClick={() => nav.step(1)}>
        <ChevronRight />
      </button>
    </>
  );
}

type Props = { id: string; navigation?: ImageNavigation; close: () => void };

export function ImageViewer({ id, navigation, close }: Props) {
  useImageKeys(navigation);
  return (
    <Modal title="查看原图" wide close={close}>
      <ZoomCanvas key={id} id={id} navigation={navigation} />
    </Modal>
  );
}

const centered = { zoom: 0, x: 0, y: 0 };
function ZoomCanvas({ id, navigation }: Omit<Props, 'close'>) {
  const frame = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef({ x: 0, y: 0 });
  const [view, setView] = useState(centered);
  const [failed, fail] = useState(false);

  // 始终在视口内留出可抓取的图像区域。
  function position(zoom: number, x: number, y: number) {
    const area = frame.current!;
    const img = image.current!;
    function limit(offset: number, viewport: number, length: number) {
      const max = (viewport + length) / 2 - Math.min(64, length / 2);
      return Math.max(-max, Math.min(max, offset));
    }
    return {
      zoom,
      x: limit(x, area.clientWidth, zoom ? img.naturalWidth * zoom : img.width),
      y: limit(y, area.clientHeight, zoom ? img.naturalHeight * zoom : img.height),
    };
  }

  function scale(factor: number, pointer?: { clientX: number; clientY: number }) {
    const el = image.current;
    if (!el?.naturalWidth || !el.width) return;
    const box = frame.current!.getBoundingClientRect();
    const fit = el.width / el.naturalWidth;
    const x = pointer ? pointer.clientX - box.left - box.width / 2 : 0;
    const y = pointer ? pointer.clientY - box.top - box.height / 2 : 0;
    setView((old) => {
      const current = old.zoom || fit;
      const zoom = factor === 1 ? 1 : Math.max(Math.min(fit, 0.05), Math.min(6, current * factor));
      const ratio = zoom / current;
      return position(zoom, x + (old.x - x) * ratio, y + (old.y - y) * ratio);
    });
  }

  useEffect(() => {
    const area = frame.current!;
    area.focus({ preventScroll: true });
    function wheel(e: WheelEvent) {
      e.preventDefault();
      if (e.deltaY) scale(e.deltaY > 0 ? 1 / 1.15 : 1.15, e);
    }
    area.addEventListener('wheel', wheel, { passive: false });
    return () => area.removeEventListener('wheel', wheel);
  }, []);

  return (
    <>
      <div
        className="fullArt"
        ref={frame}
        tabIndex={-1}
        onDoubleClick={() => (view.zoom ? setView(centered) : scale(1))}
        onPointerDown={(e) => {
          if (e.button !== 0 || !image.current?.naturalWidth) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX - view.x, y: e.clientY - view.y };
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const x = e.clientX - drag.current.x;
          const y = e.clientY - drag.current.y;
          setView(position(view.zoom, x, y));
        }}
      >
        {failed ? (
          <p>图片加载失败</p>
        ) : (
          <StudioAsset
            alt="原图"
            draggable={false}
            ref={image}
            src={src(id)}
            onError={() => fail(true)}
            style={{
              transform: 'translate(' + view.x + 'px,' + view.y + 'px)',
              ...(view.zoom && {
                width: image.current!.naturalWidth * view.zoom,
                maxWidth: 'none',
                maxHeight: 'none',
              }),
            }}
          />
        )}
      </div>
      <footer>
        <ImageSteps nav={navigation} />
        <i />
        <div className="zoom">
          <button title="缩小" onClick={() => scale(0.8)}><Minus /></button>
          <button title="原始大小" onClick={() => scale(1)}>
            {view.zoom ? Math.round(view.zoom * 100) + '%' : '适应'}
          </button>
          <button title="放大" onClick={() => scale(1.25)}><Plus /></button>
          <button title="适应窗口" onClick={() => setView(centered)}><Scan /></button>
        </div>
      </footer>
    </>
  );
}
