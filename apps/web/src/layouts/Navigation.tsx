import React, { useEffect, useRef, useState } from 'react';
import {
  Aperture,
  AudioLines,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  History,
  Images,
  ImagePlus,
  LayoutGrid,
  Menu,
  MessagesSquare,
  Settings2,
  Speech,
  X,
} from 'lucide-react';
import { capabilitiesList, labels, type Capability } from '@gateway/contracts/catalog';

const utilities = [
  ['billing', '用量', ChartNoAxesCombined],
  ['settings', '设置', Settings2],
] as const;
export type Page = Capability | `history-${Capability}` | (typeof utilities)[number][0];

const icons = { image: ImagePlus, text: MessagesSquare, speech: Speech, realtime: AudioLines };
const groups = [
  { name: '工作台', icon: LayoutGrid, prefix: '' },
  { name: '历史', icon: History, prefix: 'history-' },
] as const;
const compactScreen = window.matchMedia('(max-width: 1060px)');

type Props = { page: Page; go: (page: Page) => void; offline: boolean };

function MenuGroup({
  group,
  page,
  go,
}: Pick<Props, 'page' | 'go'> & { group: (typeof groups)[number] }) {
  const { name, icon: Icon, prefix } = group;
  const [expanded, expand] = useState(true);
  const current = capabilitiesList.find((kind) => page === prefix + kind);
  useEffect(() => {
    if (current) expand(true);
  }, [current]);
  return (
    <div className="navGroup">
      <button
        className="navHeading"
        aria-label={name}
        aria-expanded={expanded}
        onClick={() => expand(!expanded)}
      >
        <Icon />
        {name}
        <i />
        {!expanded && current && <small>{labels[current]}</small>}
        <ChevronDown />
      </button>
      <div role="group" aria-label={name} hidden={!expanded}>
        {capabilitiesList.map((kind) => {
          const id: Page = `${prefix}${kind}`;
          const ItemIcon = prefix && kind === 'image' ? Images : icons[kind];
          return (
            <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
              <ItemIcon />
              {labels[kind]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Navigation({ page, go, offline }: Props) {
  const [compact, setCompact] = useState(compactScreen.matches);
  const [open, setOpen] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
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

  function select(id: Page) {
    drawer.current?.close();
    go(id);
  }
  const status = (
    <div className="serviceState" role="status">
      <em className={offline ? 'off' : ''} />
      {offline ? '连接中断' : '本地服务'}
    </div>
  );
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
      {groups.map((group) => (
        <MenuGroup key={group.name} group={group} page={page} go={select} />
      ))}
      <div className="navUtilities">
        {utilities.map(([id, label, Icon]) => (
          <button
            key={id}
            aria-current={page === id ? 'page' : undefined}
            onClick={() => select(id)}
          >
            <Icon />
            {label}
          </button>
        ))}
        {status}
      </div>
    </nav>
  );
  if (!compact) return sidebar;
  const group = groups.find(({ prefix }) =>
    capabilitiesList.some((kind) => prefix + kind === page),
  );
  const kind = capabilitiesList.find((kind) => group && group.prefix + kind === page);
  return (
    <>
      <div className="navBar">
        <button aria-label="打开导航" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <Menu />
        </button>
        {group && kind ? (
          <>
            <span>{group.name}</span>
            <ChevronRight />
            {labels[kind]}
          </>
        ) : (
          utilities.find(([id]) => id === page)?.[1]
        )}
        <i />
        {status}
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
