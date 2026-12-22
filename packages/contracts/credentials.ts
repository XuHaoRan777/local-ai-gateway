// 业务输入和浏览器草稿中都不能保留误贴的本机身份凭据。
export const hasLocalCredential = (text: string) => /aig[pcs]_[\w-]{43}/.test(text);
