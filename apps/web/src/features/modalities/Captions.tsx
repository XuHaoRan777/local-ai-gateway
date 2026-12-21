import React, { useEffect, useRef } from 'react';
import type { CaptionControl } from '@gateway/contracts/realtime';

type Line = { text: string; final: boolean };
export type CaptionRow = {
  turnId: number;
  input?: Line;
  output?: Line;
  status: 'active' | 'interrupted' | 'done';
};

export function updateCaptions(rows: CaptionRow[], event: CaptionControl): CaptionRow[] {
  const last = rows.at(-1);
  if (event.type === 'turn_started' && (!last || event.turnId > last.turnId))
    return [...rows, { turnId: event.turnId, status: 'active' }];
  const index = rows.findIndex(row => row.turnId === event.turnId);
  if (index < 0 || rows[index].status !== 'active') return rows;
  const next = { ...rows[index] };
  if (event.type === 'caption') {
    const old = next[event.direction];
    if (old?.final) return rows;
    next[event.direction] = {
      text: (event.update === 'append' ? (old?.text ?? '') : '') + event.text,
      final: event.phase === 'final',
    };
  } else if (event.type !== 'turn_started') next.status = event.type;
  return rows.with(index, next);
}

export function Captions({ rows }: { rows: CaptionRow[] }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [rows]);
  if (!rows.length) return null;
  return (
    <div ref={list} className="captionList" aria-label="分轮字幕" role="log">
      {rows.map((row) => (
        <section key={row.turnId}>
          <strong>
            第 {row.turnId} 轮{row.status === 'interrupted' && ' · 已打断'}
          </strong>
          {(['input', 'output'] as const).map((direction) => {
            const line = row[direction];
            return (
              line && (
                <p key={direction}>
                  <span>
                    {direction === 'input' ? '本人' : '模型'} · {line.final ? '终稿' : '临时'}
                  </span>
                  {line.text}
                </p>
              )
            );
          })}
        </section>
      ))}
    </div>
  );
}
