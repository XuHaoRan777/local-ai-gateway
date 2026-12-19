import { randomUUID } from 'node:crypto';
import type { Connection } from '@gateway/contracts';
import { Fault } from '@gateway/ai-core';
// One connection budget for every modality; long-lived audio sockets on other
// connections must not consume the image worker's eight execution slots.
const occupied = new Map<string, string>();
export function reserve(id: string, connectionId: string, parallel: number) {
  if ([...occupied.values()].filter((x) => x === connectionId).length >= parallel) return false;
  occupied.set(id, connectionId);
  return true;
}
export function release(id: string) {
  occupied.delete(id);
}

export function acquire(c: Connection) {
  const id = randomUUID();
  if (!reserve(id, c.id!, c.parallel)) throw new Fault('连接繁忙，请稍后再试', 429, 'BUSY', true);
  return () => release(id);
}
