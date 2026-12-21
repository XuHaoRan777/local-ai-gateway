import React from 'react';
import type { TranscriptionCheck } from '@gateway/contracts/operations';
import { Modal } from '../../components/Modal';
import { Transcription } from '../modalities/Transcription';
import { enabled, modelUrl, type SavedModel } from './modelConfig';

export function recognitionGuide(rows: SavedModel[], checks: TranscriptionCheck[]) {
  if (!rows.length)
    return '尚未配置语音识别。新增模型，选择协议预设并填写请求地址、模型和密钥，启用后即可试转写。';
  const primary = rows.find((m) => m.primary);
  if (!primary) return '尚未设置默认模型。启用后可单独试转写，外部调用还需点击「设为默认」。';
  if (!enabled(primary)) return '默认模型或连接已停用。请重新启用，或将其他已启用的模型设为默认。';
  if (!checks.some(item => item.alias === primary.alias))
    return '默认模型暂不可用，请核对文件协议、地址和密钥。';
  return '外部调用使用默认模型。可逐行试转写 MP3 和 WAV，配置变更后请重新验证。';
}

const labels = {
  unverified: '待验证',
  verified: '验证成功',
  failed: '验证失败',
  stale: '已过期，请重验',
};
const failures: Record<string, string> = {
  FORMAT: '响应格式异常',
  INCOMPLETE: '转写未完成',
  REJECTED: '上游拒绝',
  TRANSPORT: '连接异常或超时',
};

export function CheckResults({ checks }: { checks: TranscriptionCheck[] }) {
  if (!checks.length) return <small>启用后可测试</small>;
  return checks.map((check) => (
    <div className="checkResult" key={check.conditions.format}>
      <b>{check.conditions.format.toUpperCase()}</b>
      <div>
        <span data-status={check.status}>{labels[check.status]}</span>
        {check.status === 'failed' && <span> · {failures[check.code] ?? check.code}</span>}
        {'checkedAt' in check && (
          <time dateTime={check.checkedAt}>
            {check.source === 'mock' ? '模拟' : '上游'} ·{' '}
            {new Date(check.checkedAt).toLocaleString('zh-CN', {
              hour12: false,
            })}
          </time>
        )}
      </div>
    </div>
  ));
}

export function CheckDialog({
  row,
  targetRef,
  close,
  notify,
}: {
  row: SavedModel;
  targetRef: string;
  close: () => void;
  notify: (message: string) => void;
}) {
  return (
    <Modal title="试转写" close={close} wide>
      <div className="checkDialog">
        <div className="checkDestination">
          <b>
            {row.name} · {row.alias}
          </b>
          <span>发送至 {modelUrl(row)}</span>
          <span>上游模型 {row.upstream}</span>
        </div>
        <Transcription entry={row} test={{ targetRef }} active notify={notify} />
      </div>
    </Modal>
  );
}
