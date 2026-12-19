import React, { useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, Download } from 'lucide-react';
import type { Job } from '@gateway/contracts';
import { src } from '../../api/studio';
import { Modal } from '../../components/Modal';
import { RecordFields, recordTime, TokenUsage } from '../../components/RecordDetails';
import { statuses } from './status';
import './imageDetails.css';

type Props = {
  job: Job;
  index: number;
  choose: (index: number) => void;
  close: () => void;
  actions?: React.ReactNode;
};

function option(value?: string) {
  return !value || value.toLowerCase() === 'auto' ? '自动' : value;
}

function Artwork({ id, label }: { id: string; label: string }) {
  const [size, setSize] = useState('');
  const [failed, fail] = useState(false);
  return (
    <div className="detailArt">
      {failed ? (
        <p>图片加载失败</p>
      ) : (
        <img
          alt={label}
          src={src(id)}
          onLoad={({ currentTarget: image }) =>
            setSize(image.naturalWidth + ' × ' + image.naturalHeight)
          }
          onError={() => fail(true)}
        />
      )}
      {size && <span>{size} px</span>}
    </div>
  );
}

export function ImageDetails({ job, index, choose, close, actions }: Props) {
  const { params, results, usage } = job;
  const refs = params.referenceAssetIds;
  const [reference, preview] = useState(-1);
  const [copy, setCopy] = useState('');
  const id = results[index];
  const asset = refs[reference] || id;
  const multiple = results.length > 1;
  const extras = Object.entries(usage).filter(
    ([name]) => !['total', 'input', 'output'].includes(name),
  );
  const original = params.originalPrompt;
  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(params.prompt);
      setCopy('已复制');
    } catch {
      setCopy('请手动复制');
    }
  }
  return (
    <Modal title="作品详情" close={close} wide>
      <div className="imageDetails">
        <div className="detailPreview">
          {asset ? (
            <Artwork key={asset} id={asset} label={refs[reference] ? '参考图预览' : '生成结果'} />
          ) : (
            <div className="detailArt">{statuses[job.status]}</div>
          )}
          {asset && (
            <div className="row">
              {refs[reference] ? (
                <>
                  <span>参考图 {reference + 1}</span>
                  <button className="ink" onClick={() => preview(-1)}>
                    返回作品
                  </button>
                </>
              ) : multiple ? (
                <>
                  <button
                    title="上一张"
                    onClick={() => choose((index + results.length - 1) % results.length)}
                  >
                    <ChevronLeft />
                  </button>
                  <span>
                    {index + 1} / {results.length}
                  </span>
                  <button title="下一张" onClick={() => choose((index + 1) % results.length)}>
                    <ChevronRight />
                  </button>
                </>
              ) : (
                <span>生成结果</span>
              )}
              <i />
              <a download href={src(asset) + '?download=1'}>
                <Download />
                下载原图
              </a>
            </div>
          )}
        </div>
        <div className="detailInfo">
          <div className="row">
            <h3>{original && original !== params.prompt ? '最终提示词' : '提示词'}</h3>
            <i />
            <button title="复制提示词" onClick={copyPrompt}>
              {copy === '已复制' ? <Check /> : <Copy />}
              {copy || '复制'}
            </button>
          </div>
          <p className="prose">{params.prompt}</p>
          {original && original !== params.prompt && (
            <details>
              <summary>原始提示词</summary>
              <p className="prose">{original}</p>
            </details>
          )}
          {!!refs.length && (
            <div className="detailRefs">
              <span>参考图</span>
              {refs.map((ref, i) => (
                <button
                  key={i}
                  title={'查看参考图 ' + (i + 1)}
                  aria-pressed={reference === i}
                  onClick={() => preview(reference === i ? -1 : i)}
                >
                  <img alt={'参考图 ' + (i + 1)} src={src(ref, true)} />
                </button>
              ))}
            </div>
          )}
          <TokenUsage units={usage} task />
          {!!extras.length && (
            <RecordFields
              rows={extras.map(([key, value]) => [
                key === 'images' ? '上报图片数' : key,
                String(value),
              ])}
            />
          )}
          <h3>生成参数</h3>
          <div className="imageMetadata">
            <RecordFields
              rows={[
                ['模型名称', job.name],
                ['模型别名', params.model],
              ]}
            />
            <div className="parameterPairs">
              <RecordFields
                rows={[
                  ['生成方式', refs.length ? '参考图生成' : '文生图'],
                  ['画面比例', option(params.aspectRatio)],
                  ['任务状态', statuses[job.status]],
                ]}
              />
              <RecordFields
                rows={[
                  ['请求数量', (params.count ?? 1) + ' 张'],
                  ['分辨率', option(params.resolution)],
                  ['任务耗时', job.elapsed + ' 秒'],
                ]}
              />
            </div>
            <RecordFields
              rows={[
                ['创建时间', recordTime(job.created) + ' 北京时间'],
                ['任务 ID', job.jobId],
              ]}
            />
          </div>
          {job.error && <strong>{job.error}</strong>}
          {actions && !refs[reference] && <div className="row detailActions">{actions}</div>}
        </div>
      </div>
    </Modal>
  );
}
