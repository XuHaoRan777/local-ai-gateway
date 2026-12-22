import React, { useEffect, useRef, useState } from 'react';
import {
  Aperture, LogOut,
  AudioLines,
  ChartColumn,
  History,
  Image,
  Menu,
  MessagesSquare,
  PanelsTopLeft,
  Settings,
  AudioWaveform,
  FileAudio,
  X,
} from 'lucide-react';
import { exitStudio, isolated } from '../api/access';
import { capabilitiesList, labels, type Capability } from '@gateway/contracts/catalog';

export type Page = Capability | `history-${Capability}` | `settings-${Capability}` | 'billing';
const icons = { image: Image, text: MessagesSquare, speech: AudioLines, realtime: AudioWaveform, transcription:FileAudio };
const sections = [
  { name: '工作台', icon: PanelsTopLeft, prefix: '' },
  { name: '历史', icon: History, prefix: 'history-' },
  { name: '用量', icon: ChartColumn, prefix: 'billing' },
  { name: '设置', icon: Settings, prefix: 'settings-' },
] as const;
const compactScreen = window.matchMedia('(max-width: 1060px)');

type Props = { page: Page; go: (page: Page) => void; offline: boolean };

export function Navigation({ page, go, offline }: Props) {
  const [compact, setCompact] = useState(compactScreen.matches);
  const [open, setOpen] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const kind = capabilitiesList.find((k) => page === k || page.endsWith('-' + k));
  const [last, remember] = useState<Capability>('image');
  useEffect(() => {
    if (kind) remember(kind);
  }, [kind]);
  const category = kind ?? last;
  const section = sections.find(({ prefix }) =>
    prefix === 'billing' ? page === prefix : page === prefix + category,
  )!;
  useEffect(() => {
    const resize = () => {
      setCompact(compactScreen.matches);
      setOpen(false);
    };
    compactScreen.addEventListener('change', resize);
    return () => compactScreen.removeEventListener('change', resize);
  }, []);
  useEffect(() => {
    if (open) drawer.current?.showModal();
  }, [open]);

  const sidebar = (
    <nav className="sidebar" aria-label="主导航">
      <div className="brand">
        <Aperture />
        取景
        {compact && (
          <button aria-label="关闭导航" onClick={() => drawer.current?.close()}>
            <X />
          </button>
        )}
      </div>
      {sections.map(({ name, icon: Icon, prefix }) => (
        <button
          key={name}
          className="navHeading"
          aria-current={section.prefix === prefix ? 'page' : undefined}
          onClick={() => {
            drawer.current?.close();
            go(prefix === 'billing' ? prefix : `${prefix}${category}`);
          }}
        >
          <Icon />
          {name}
        </button>
      ))}
    </nav>
  );
  const { prefix, name } = section;
  return (
    <>
      {!compact && sidebar}
      <div className="navBar">
        {compact && (
          <button aria-label="打开导航" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            <Menu />
            {name}
          </button>
        )}
        {prefix !== 'billing' ? (
          <nav aria-label={name + '类别'}>
            {capabilitiesList.map((k) => {
              const Icon = icons[k];
              return (
                <button
                  key={k}
                  aria-current={k === category ? 'page' : undefined}
                  onClick={() => go(`${prefix}${k}`)}
                >
                  <Icon />
                  {labels[k]}
                </button>
              );
            })}
          </nav>
        ) : (
          !compact && <b>用量</b>
        )}
        {isolated() && <button className="exitStudio" onClick={() =>
          exitStudio().catch(() => alert('退出未确认，请检查连接后重试'))}><LogOut />退出工作台</button>}
        {offline && (
          <span className="serviceState" role="status">
            <em />
            连接中断
          </span>
        )}
      </div>
      {open && (
        <dialog
          className="navDrawer"
          aria-label="导航"
          ref={drawer}
          onClose={() => setOpen(false)}
          onClick={(e) => {
            if (e.target === e.currentTarget) e.currentTarget.close();
          }}
        >
          {sidebar}
        </dialog>
      )}
    </>
  );
}
