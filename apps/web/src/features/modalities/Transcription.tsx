import React, { useEffect, useRef, useState } from 'react';
import { FileAudio, Copy, Upload, X } from 'lucide-react';
import { uploadBytes } from '@gateway/contracts/operations';
import { api } from '../../api/studio';

type Props = {
  entry?: { name: string; alias: string };
  test?: { targetRef: string };
  lock?: (v: boolean) => void;
  notify: (s: string) => void;
  active: boolean;
};

export function Transcription({ entry, lock, notify, active, test }: Props) {
  const pending = useRef<AbortController | null>(null);
  const [expired, setExpired] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);
  const picker = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const [recording, setRecording] = useState<{ file: File; url: string }>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const [result, setResult] = useState<{ text: string; model: string }>();
  useEffect(
    () => () => {
      if (recording) URL.revokeObjectURL(recording.url);
    },
    [recording],
  );
  useEffect(() => {
    if (!active) player.current?.pause();
  }, [active]);

  function select(file?: File) {
    if (busy || expired) return;
    fail('');
    setResult(undefined);
    setRecording(undefined);
    if (!file) return;
    if ((!test && !/\.(mp3|wav)$/i.test(file.name)) || !file.size || file.size > uploadBytes)
      return fail('请选择不超过 12 MiB 的 MP3 或 WAV 录音');
    setRecording({ file, url: URL.createObjectURL(file) });
  }
  async function submit() {
    if (
      !recording ||
      !entry ||
      busy ||
      pending.current ||
      expired ||
      (test && (!test.targetRef || result))
    )
      return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    lock?.(true);
    fail('');
    setResult(undefined);
    try {
      const body = new FormData();
      body.set('model', entry.alias);
      body.set('file', recording.file);
      const response = test
        ? await api('audio/transcriptions/test', body, 'POST', undefined, {
            targetRef: test.targetRef,
            signal: controller.signal,
          })
        : await api('audio/transcriptions', body);
      setResult({ text: response.text, model: entry.name });
    } catch (e) {
      if (test && e instanceof Error && 'status' in e && e.status === 409) {
        setExpired(true);
        return fail('发送目标已变更或失效。请关闭窗口，核对刷新后的配置并重新选择录音。');
      }
      fail(e instanceof Error ? e.message : '识别失败，请检查录音和模型配置');
    } finally {
      setBusy(false);
      pending.current = null;
      lock?.(false);
    }
  }
  return (
    <>
      <input
        ref={picker}
        type="file"
        hidden
        disabled={busy || expired}
        accept=".mp3,.wav"
        aria-label="选择录音文件"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) select(file);
          e.target.value = '';
        }}
      />
      <section
        className="clip voiceFile"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (expired) return;
          if (test && e.dataTransfer.files.length !== 1) {
            if (!busy) {
              select();
              fail('请一次选择一份录音');
            }
            return;
          }
          select(e.dataTransfer.files[0]);
        }}
      >
        <div className="row">
          <FileAudio />
          <b>{recording ? recording.file.name : '将录音拖到这里'}</b>
          <small>
            {recording
              ? (recording.file.size / 1024 / 1024).toFixed(2) + ' MiB'
              : 'MP3 / WAV · 最大 12 MiB · 百炼最长 5 分钟'}
          </small>
          <i />
          <button disabled={busy || expired} onClick={() => picker.current?.click()}>
            <Upload />
            {recording ? '更换录音' : '选择录音'}
          </button>
          {recording && (
            <button disabled={busy || expired} aria-label="移除录音" onClick={() => select()}>
              <X />
            </button>
          )}
        </div>
        {recording && <audio controls ref={player} src={recording.url} />}
      </section>
      <section className="script recognition">
        <div className="row">
          <b>识别文本</b>
          <small>{result?.model}</small>
          <i />
          <button
            disabled={!result?.text}
            onClick={() =>
              navigator.clipboard.writeText(result!.text).then(
                () => notify('已复制'),
                () => notify('请手动复制识别文本'),
              )
            }
          >
            <Copy />
            复制
          </button>
        </div>
        <div className="answer" aria-live="polite">
          {busy
            ? '正在识别录音…'
            : result
              ? result.text || (test ? '接口已返回空文本，未识别出文字' : '没有识别到语音')
              : test
                ? '仅验证本次文件能否转写，识别质量请自行核对。'
                : '识别后可在这里查看和复制文字'}
        </div>
      </section>
      {error && <strong role="alert">{error}</strong>}
      <div className="synth row">
        <p>
          {test
            ? '确认后将上传录音，可能产生费用。历史仅记录调用信息。'
            : '开始识别后，录音会发送给所选厂商。历史仅记录调用信息。'}
        </p>
        <i />
        <button
          className="primary"
          disabled={
            !entry || !recording || busy || expired || !!(test && (!test.targetRef || result))
          }
          onClick={submit}
        >
          {busy ? '识别中…' : test ? (result ? '已试转写' : '确认发送并试转写') : '开始识别'}
        </button>
      </div>
    </>
  );
}
