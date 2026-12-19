import { requireThat } from '@gateway/ai-core';
import { decrypt, q } from '@api/database/db.ts';
const sensitive =
  /(?:sk-|AIza|ig_)[\w-]{10,}|Bearer\s+(?!\{\{apiKey\}\})[a-zA-Z\d._-]{6,}|(?:api[-_]?key|secret|access_token|password|authorization)["']?\s*[:=]\s*["']?(?!Bearer \{\{apiKey\}\}|\{\{apiKey\}\})[\w-]{6,}|[?&](?:key|token|sig|signature|x-amz-signature)=|data:image\//i;
export async function safe(x: unknown) {
  const text = typeof x === 'string' ? x : JSON.stringify(x);
  requireThat(text.length < 70000 && !sensitive.test(text), '请清除密钥、签名、图片和私密信息');
  for (const { id, secret } of await q('select id,secret from connections where secret is not null')) {
    const s = decrypt(secret, id);
    requireThat(!text.includes(s), '内容包含已保存的密钥');
  }
}
