import type { IncomingMessage } from 'node:http';
import { Fault } from '@gateway/ai-core';

export const maxJsonBytes = 64 * 1024 * 1024;

// Error messages can contain keys, prompts, signed URLs or HTML. Never log or
// forward them. Only a fixed set of diagnostic categories leaves this function.
function category(code: number, body: string, report?: (body: unknown) => void) {
  let reason = '';
  try {
    const obj = JSON.parse(body);
    report?.(obj);
    const error = obj?.error ?? obj;
    reason = [error?.code, error?.type, error?.message, typeof error === 'string' ? error : '']
      .filter((x) => typeof x === 'string')
      .map((s) => s.slice(0, 8192))
      .join(' ');
  } catch {
    /* Some edge servers reply with HTML or no body. */
  }
  if (/no[ _-]available[ _-](channel|provider)|无可用渠道|没有可用渠道|无可用的渠道/i.test(reason))
    return '厂商报告无可用渠道，请核对上游模型 ID、令牌分组和供应商服务状态';
  if (/insufficient[ _-](balance|quota)|余额不足|额度不足/i.test(reason))
    return '厂商报告可用额度不足，请核对账户与令牌额度';
  if (/model[ _-]not[ _-]found|invalid[ _-]model|模型不存在/i.test(reason))
    return '厂商未找到模型，请检查上游模型 ID 和令牌权限';
  if (/content[ _-]policy|safety[ _-]violation|内容审核|安全策略/i.test(reason))
    return '厂商内容审核未通过';
  if (code === 401 || /invalid[ _-]api[ _-]key|incorrect api key/i.test(reason))
    return '厂商认证失败，请核对密钥、请求头名称和 Bearer 前缀';
  if (code === 403) return '厂商拒绝访问，请检查令牌权限、来源限制和模型分组';
  if (code === 404) return '请求地址或模型不存在，请检查完整路径和模型 ID';
  if (code === 429) return '请求受限，请核对厂商频率限制和可用额度';
  if (code === 400 || code === 422) return '厂商拒绝参数，请核对请求内容与模型支持的参数范围';
  if (code >= 300 && code < 400) return '厂商返回了重定向，请直接填写最终 HTTPS 地址';
  if (code >= 500 || code === 408) return '上游服务异常，请先核对厂商日志和账单，避免重复提交';
  return '厂商拒绝了请求，请检查接口文档和调用记录';
}

export async function providerFailure(
  res: IncomingMessage,
  code: number,
  report?: (body: unknown) => void,
): Promise<never> {
  const chunks: Buffer[] = [];
  const timeout = setTimeout(() => res.destroy(), 1000);
  // 仅取诊断时沿用小窗口。对话还需读取 JSON 尾部可能存在的用量。
  let remaining = report ? maxJsonBytes : 8192;
  try {
    for await (const chunk of res) {
      chunks.push(chunk.subarray(0, remaining));
      remaining -= chunk.length;
      if (remaining <= 0) break;
    }
  } catch {
    /* Preserve the received status even when the body is incomplete. */
  } finally {
    clearTimeout(timeout);
    res.destroy();
  }
  throw new Fault(
    '上游 HTTP ' + code + ' · ' + category(code, Buffer.concat(chunks).toString(), report),
    502,
    code >= 500 || code === 408 ? 'TRANSPORT' : 'REJECTED',
  );
}
