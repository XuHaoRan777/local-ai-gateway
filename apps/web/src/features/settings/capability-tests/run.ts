import { studioFetch } from '../../../api/access';
import { api } from '../../../api/studio';
import type {
  TestBatch,
  TestCase,
  TestExecution,
  RecordingSample,
} from '@gateway/contracts/capability-tests';
import { connect, type MicAction } from './live';

const path = 'capability-tests';

// 计量按上海受理月归档。尝试起点到终态跨过月界时，两个自然月都要核对。
export function callMonths(checkedAt?: string, durationMs?: number) {
  const end = checkedAt ? Date.parse(checkedAt) : Date.now();
  const month = (time: number) => new Date(time + 8 * 3600_000).toISOString().slice(0, 7);
  return [...new Set([month(end - (durationMs ?? 30 * 60_000)), month(end)])];
}
export type Recording = { file: File; sample: RecordingSample };
export async function identify(file: File): Promise<Recording> {
  if (!file.size || file.size > 12 * 1024 * 1024)
    throw new Error('请选择 12 MiB 以内的 MP3 或 WAV 短录音');
  const bytes = await file.arrayBuffer();
  const head = new TextDecoder().decode(bytes.slice(0, 4));
  const format = head === 'RIFF' ? 'wav' : 'mp3';
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return {
    file,
    sample: { format, digest: Array.from(hash, (v) => v.toString(16).padStart(2, '0')).join('') },
  };
}
export const underway = (b: TestBatch) =>
  b.items.some((i) => ['running', 'queued', 'ticket'].includes(i.status));

export class TestRun {
  private abort = new AbortController();
  private id?: string;
  private stopping?: Promise<void>;
  constructor(
    private update: (b: TestBatch) => void,
    private mic: (action?: MicAction) => void,
    private output: (i: number, value: string) => void,
    private lost: () => void,
  ) {}
  async stop() {
    if (this.id) this.stopping ??= this.stopServer();
    this.abort.abort();
    return this.stopping;
  }
  private async stopServer() {
    try {
      const r = await studioFetch('/studio/' + path + '/' + this.id, {
        method: 'DELETE',
        headers: { 'X-Studio': '1' },
        keepalive: true,
      });
      if (!r.ok) throw new Error();
      let current: TestBatch = await r.json();
      this.update(current);
      // 中止传输后服务端仍需结算。已受理的图像则保留原队列，可手动查询。
      for (
        let i = 0;
        i < 5 &&
        current.items.some(
          (row) =>
            row.status === 'running' &&
            !['image_generate', 'image_edit', 'transparent'].includes(row.caseId),
        );
        i++
      ) {
        await new Promise((resolve) => window.setTimeout(resolve, 200));
        current = await api(path + '/' + this.id);
        this.update(current);
      }
    } catch {
      this.lost();
    }
  }
  async run(confirmationRef: string, selected: TestCase[], maxCalls: number, file?: Recording) {
    const { signal } = this.abort;
    const items = selected.map(({ caseId, targetRef, status }) => ({
      caseId,
      targetRef,
      recording: status === 'recording' ? file?.sample : undefined,
    }));
    let batch: TestBatch = await api(path, { confirmationRef, items, maxCalls });
    this.id = batch.batchId;
    if (signal.aborted) return this.stop();
    const url = path + '/' + this.id;
    this.update(batch);
    try {
      for (let i = 0; i < maxCalls && !signal.aborted; i++) {
        const item = selected[i];
        const body = item.status === 'recording' ? new FormData() : {};
        if (body instanceof FormData) body.set('file', file!.file, 'voice.' + file!.sample.format);
        this.update({
          ...batch,
          items: batch.items.map((v, j) => (i === j ? { ...v, status: 'running' } : v)),
        });
        const { ticket, output, ...state } = await this.execute(batch, i, body, item.targetRef!);
        if (signal.aborted) break;
        this.update(state);
        if (output) this.output(i, output);
        if (ticket) {
          let connected = true;
          try {
            await connect(ticket, item.caseId, signal, this.mic, () => {
              // 已收到服务端 ready，建连名额已核销。计数取服务端快照。
              void api(url)
                .then((current: TestBatch) => {
                  if (connected && !signal.aborted && current.items[i].status === 'running')
                    this.update(current);
                })
                .catch(() => {
                  /* 仍有连接，结束时再读最终结算。 */
                });
            });
          } catch (error) {
            connected = false;
            // 连接关闭先于调用日志结算。先取到终态，避免把断连或拒绝改写成主动取消。
            for (let n = 0; n < 5 && !signal.aborted; n++) {
              await new Promise((resolve) => window.setTimeout(resolve, 150));
              const latest: TestBatch = await api(url);
              if (signal.aborted) break;
              this.update(latest);
              if (!underway(latest) || latest.items[i].status === 'ticket') break;
            }
            throw error;
          } finally {
            connected = false;
          }
        }
        let latest = state;
        while (!signal.aborted && underway(latest)) {
          await new Promise((resolve) => window.setTimeout(resolve, 350));
          if (signal.aborted) break;
          latest = await api(url);
          if (!signal.aborted) this.update(latest);
        }
        if (
          latest.stopped ||
          signal.aborted ||
          !['passed', 'failed'].includes(latest.items[i].status)
        )
          break;
        batch = latest;
      }
    } catch (error) {
      const cancelled = signal.aborted;
      await this.stop();
      if (!cancelled) throw error;
    }
    if (signal.aborted) await this.stop();
  }
  private async execute(
    batch: TestBatch,
    i: number,
    body: object,
    targetRef: string,
  ): Promise<TestExecution> {
    const url = path + '/' + batch.batchId;
    const { signal } = this.abort;
    let active = true;
    const refresh = async () => {
      try {
        const latest: TestBatch = await api(url);
        if (active && !signal.aborted && latest.items[i].status === 'running') this.update(latest);
      } catch {
        /* 执行请求仍在等待，最终以其结果或停止回执为准。 */
      }
      if (active && !signal.aborted) timer = window.setTimeout(refresh, 900);
    };
    let timer = window.setTimeout(refresh, 600);
    try {
      return await api(url + '/items/' + i, body, 'POST', undefined, { targetRef, signal });
    } finally {
      active = false;
      window.clearTimeout(timer);
    }
  }
}
