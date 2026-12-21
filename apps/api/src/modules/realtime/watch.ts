import { asrLimits } from '@gateway/contracts/realtime.ts';

// 建连、空闲和总时长互相独立。定期复查不叠加，异常时不能沿用上次结果。
export function watchLive(
  unchanged: () => Promise<boolean>,
  stop: (message: string, code: string) => void,
) {
  let limit: NodeJS.Timeout | undefined;
  let checking = false,
    closed = false;
  let idle = setTimeout(() => stop('上游握手超时', 'HANDSHAKE_TIMEOUT'), 15000);
  function reset(ms = asrLimits.idleSeconds * 1000) {
    clearTimeout(idle);
    idle = setTimeout(() => stop('会话等待超时', 'TIMEOUT'), ms);
  }
  const watch = setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      if (!(await unchanged()) && !closed) stop('模型配置已变更', 'CONFIG_CHANGED');
    } catch {
      if (!closed) stop('无法检查模型配置', 'CONFIG_CHECK');
    } finally {
      checking = false;
    }
  }, 3000);
  return {
    reset,
    ready() {
      limit = setTimeout(
        () => stop('本次会话已达 10 分钟', 'SESSION_LIMIT'),
        asrLimits.sessionSeconds * 1000,
      );
      reset();
    },
    dispose() {
      closed = true;
      clearInterval(watch);
      clearTimeout(idle);
      clearTimeout(limit);
    },
  };
}
