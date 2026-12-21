import { Fault, requireThat } from '../providers/request.ts';

const maxEvent = 4 * 1024 * 1024;

// 按字节识别空行。CR、LF 不会出现在 UTF-8 多字节序列内，完整事件才解码。
export async function* events(source: AsyncIterable<Uint8Array>, maxBytes: number) {
  let buffer = new Uint8Array(4096);
  let length = 0,
    total = 0,
    wireBytes = 0,
    line = 0,
    cr = false;
  let pending: { event: string; data: string } | undefined;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for await (const chunk of source) {
    for (const byte of chunk) {
      if (++total > maxBytes) throw new Fault('上游响应超过大小限制', 502, 'LIMIT');
      const paired = cr && byte === 10;
      cr = byte === 13;
      // 下一事件开始时再清零，跨网络分片的 CRLF 两字节都归前一事件。
      if (!paired && !length) wireBytes = 0;
      if (++wireBytes > maxEvent) throw new Fault('上游事件超过大小限制', 502, 'LIMIT');
      if (paired) continue;
      if (pending) {
        yield pending;
        pending = undefined;
      }
      const newline = byte === 10 || cr;
      if (!newline || line < length) {
        if (length === buffer.length) {
          const larger = new Uint8Array(length * 2);
          larger.set(buffer);
          buffer = larger;
        }
        buffer[length++] = newline ? 10 : byte;
        if (newline) line = length;
        continue;
      }
      if (!length) continue;
      let raw: string;
      try {
        raw = decoder.decode(buffer.subarray(0, length));
      } catch {
        throw new Fault('上游事件编码异常', 502, 'FORMAT');
      }
      length = line = 0;
      const data = [];
      let event = '';
      for (const field of raw.split('\n')) {
        if (!field || field.startsWith(':')) continue;
        const colon = field.indexOf(':');
        const name = colon < 0 ? field : field.slice(0, colon);
        const value = colon < 0 ? '' : field.slice(colon + 1).replace(/^ /, '');
        if (name === 'data') data.push(value);
        else if (name === 'event') event = value;
        else requireThat(name === 'id' || name === 'retry', '上游事件字段异常', 502, 'FORMAT');
      }
      if (data.length) {
        const frame = { event, data: data.join('\n') };
        // 恰好到上限且以 CR 结束时，下一字节若为 LF 应先拒绝，不能先发首段。
        if (cr && wireBytes === maxEvent) pending = frame;
        else yield frame;
      } else requireThat(!event || event === 'ping', '上游事件为空', 502, 'FORMAT');
    }
  }
  if (pending) yield pending;
  requireThat(!length, '上游事件中断', 502, 'INCOMPLETE');
}
