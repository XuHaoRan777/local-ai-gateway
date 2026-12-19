import React from 'react';
import {
  ChartNoAxesCombined,
  MessagesSquare,
  Speech,
  AudioLines,
  Aperture,
  PenLine,
  Images,
  Settings2,
} from 'lucide-react';
const items = [
  ['image', '图像', PenLine],
  ['text', '文本', MessagesSquare],
  ['speech', '语音合成', Speech],
  ['realtime', '实时语音', AudioLines],
  ['gallery', '图库', Images],
  ['billing', '用量', ChartNoAxesCombined],
  ['settings', '设置', Settings2],
] as const;
export type Page = (typeof items)[number][0];
export function Navigation({
  page,
  go,
  offline,
}: {
  page: Page;
  go: (p: Page) => void;
  offline: boolean;
}) {
  return (
    <nav>
      <div className="brand">
        <Aperture />
        取景
      </div>
      <div>
        {items.map(([id, label, Icon]) => (
          <button key={id} className={id === page ? 'active' : ''} onClick={() => go(id)}>
            <Icon />
            {label}
          </button>
        ))}
      </div>
      <div className="state">
        <em className={offline ? 'off' : ''} />
        {offline ? '连接中断' : '本地服务'}
      </div>
    </nav>
  );
}
