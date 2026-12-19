export const statuses: Record<string, string> = {
  queued: '等待中',
  submitting: '正在提交',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  needs_review: '待核实',
};
export const pending = (status: string) => ['queued', 'submitting', 'running'].includes(status);
