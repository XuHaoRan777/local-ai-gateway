import { randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { requireThat } from '@gateway/ai-core';
import { hash } from '@api/database/db.ts';
import type { capture } from '../models/verification.ts';
import type { RouteSnapshot } from '../models/purpose-routing.ts';
import type { LiveTest } from '../capability-tests/live-test.ts';

export type Ticket = {
  test?: LiveTest;
  details: boolean;
  accept?: ReturnType<typeof capture>;
  request: string;
  owner: string;
  model: string;
  voice?: string;
  instructions?: string;
  auto: boolean;
  binding?: string;
  route?: RouteSnapshot;
  expires: number;
  version: string;
};
const tickets = new Map<string, Ticket>();
export const ttl = 30000;

export function reserve(ticket: Omit<Ticket, 'expires'>) {
  requireThat(tickets.size < 128, '待连接会话过多', 429, 'BUSY');
  const value = randomBytes(32).toString('hex');
  const digest = hash(value);
  tickets.set(digest, { ...ticket, expires: Date.now() + ttl });
  const clear = () => {
    tickets.delete(digest);
    ticket.test?.attempt.signal.removeEventListener('abort', clear);
  };
  setTimeout(clear, ttl).unref();
  ticket.test?.attempt.signal.addEventListener('abort', clear, { once: true });
  return value;
}

// 只拦下本进程的有效票据，普通的 64 位十六进制摘要仍可用于业务输入。
export function containsTicket(text: string) {
  if (!tickets.size) return false;
  for (const [value] of text.matchAll(/(?<![a-f0-9])[a-f0-9]{64}(?![a-f0-9])/g)) {
    if (tickets.has(hash(value))) return true;
  }
  return false;
}

export function takeTicket(value: string, h: IncomingHttpHeaders) {
  const digest = hash(value),
    ticket = tickets.get(digest);
  if (
    !ticket ||
    ticket.expires <= Date.now() ||
    (ticket.owner === 'studio' && !h.origin) ||
    (ticket.test && (!ticket.test.valid() || 'x-project' in h ||
      'x-owner' in h || 'x-source' in h || 'x-result' in h || 'idempotency-key' in h)) ||
    (ticket.test &&
      ['x-verify-capability', 'x-studio', 'x-studio-target'].some((name) => name in h))
  ) return;
  // 升级前同步消费，握手和后续调用均只使用票据中的归属。
  tickets.delete(digest);
  return ticket;
}
