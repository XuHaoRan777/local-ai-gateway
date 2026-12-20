import React, { useEffect, useRef, useState } from 'react';
import { FileAudio, Copy, Upload, X } from 'lucide-react';
import type { Entry } from '@gateway/contracts/catalog';
import { api } from '../../api/studio';

type Props = {
  entry?: Entry;
  lock: (v: boolean) => void;
  notify: (s: string) => void;
  active: boolean;
};

export function Transcription({ entry, lock, notify, active }: Props) {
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
    if (busy) return;
    fail('');
    setResult(undefined);
    setRecording(undefined);
    if (!file) return;
    if (!/\.(mp3|wav)$/i.test(file.name) || !file.size || file.size > 12 * 1024 * 1024)
      return fail('请选择不超过 12 MiB 的 MP3 或 WAV 录音');
    setRecording({ file, url: URL.createObjectURL(file) });
  }
  async function submit() {
    if (!recording || !entry || busy) return;
    setBusy(true);
    lock(true);
    fail('');
    setResult(undefined);
    try {
      const body = new FormData();
      body.set('model', entry.alias);
      body.set('file', recording.file);
      const response = await api('audio/transcriptions', body);
      setResult({ text: response.text, model: entry.name });
    } catch (e) {
      fail(e instanceof Error ? e.message : '识别失败，请检查录音和模型配置');
    } finally {
      setBusy(false);
      lock(false);
    }
  }
  return (
    <>
      <input
        ref={picker}
        type="file"
        hidden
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
          select(e.dataTransfer.files[0]);
        }}
      >
        <div className="row">
          <FileAudio />
          <b>{recording ? recording.file.name : '将录音拖到这里'}</b>
          <small>
            {recording
              ? (recording.file.size / 1024 / 1024).toFixed(2) + ' MiB'
              : 'MP3 / WAV · 最大 12 MiB'}
          </small>
          <i />
          <button disabled={busy} onClick={() => picker.current?.click()}>
            <Upload />
            {recording ? '更换录音' : '选择录音'}
          </button>
          {recording && (
            <button disabled={busy} aria-label="移除录音" onClick={() => select()}>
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
              ? result.text || '没有识别到语音'
              : '识别后可在这里查看和复制文字'}
        </div>
      </section>
      {error && <strong role="alert">{error}</strong>}
      <div className="synth row">
        <p>开始识别后，录音会发送给所选厂商。历史仅记录调用信息。</p>
        <i />
        <button className="primary" disabled={!entry || !recording || busy} onClick={submit}>
          {busy ? '识别中…' : '开始识别'}
        </button>
      </div>
    </>
  );
}
