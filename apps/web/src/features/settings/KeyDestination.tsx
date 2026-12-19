import React from 'react';
import type { Connection } from '@gateway/contracts';

export function KeyDestination({ previous, url }: { previous: Connection; url: string }) {
  if (previous.auth === 'none') return null;
  try {
    const next = new URL(url.trim().replace(/^wss:/i, 'https:'));
    if (
      next.origin === new URL(previous.base).origin ||
      !['https:', 'http:'].includes(next.protocol)
    )
      return null;
    return <strong role="status">地址已跨站，调用时会将原密钥发送到 {next.origin}</strong>;
  } catch {
    // 输入过程中地址可能还不完整，保存时仍执行地址校验。
    return null;
  }
}
