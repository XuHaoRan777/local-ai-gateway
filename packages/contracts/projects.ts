// 业务输入和浏览器草稿中都不能保留误贴的本机身份凭据。
export const hasLocalCredential = (text: string) => /aig[pcs]_[\w-]{43}/.test(text);

export type AccessAction = 'enable' | 'unlock' | 'disable';
export type StudioAccess = {
  isolated: boolean;
  session?: string;
  expiresAt?: string;
};
export type Project = {
  id: string;
  name: string;
  enabled: boolean;
  hasToken: boolean;
  revision: string;
};
export type IssuedProject = Project & { token: string };

export type ProjectLimitEdit = {
  revision: string;
  monthlyCalls: number | null;
  concurrentCalls: number | null;
};
export type ProjectLimits = ProjectLimitEdit & {
  month: string;
  used: number;
  active: number;
};

export type ProjectLimitCode = 'PROJECT_MONTHLY_LIMIT' | 'PROJECT_CONCURRENCY_LIMIT';
export function isProjectLimit(code: unknown): code is ProjectLimitCode {
  return code === 'PROJECT_MONTHLY_LIMIT' || code === 'PROJECT_CONCURRENCY_LIMIT';
}
