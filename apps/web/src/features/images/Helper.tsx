import { studioFetch } from '../../api/access';
import React, { useState } from 'react';
import { Modal } from '../../components/Modal';
import { api, src, asData } from '../../api/studio';
export function Helper({
  helpers,
  initial,
  prompt,
  refs,
  close,
  useText,
}: {
  helpers: any[];
  initial: string;
  prompt: string;
  refs: string[];
  close: () => void;
  useText: (t: string, old: string) => void;
}) {
  const [alias, setAlias] = useState((helpers.find((x) => x.primary) || helpers[0]).alias),
    [kind, setKind] = useState(initial),
    [text, setText] = useState(prompt),
    [note, setNote] = useState(''),
    [ids, setIds] = useState<string[]>([]),
    [files, setFiles] = useState<File[]>([]),
    [loading, setLoading] = useState(false),
    [result, setResult] = useState(''),
    [old, setOld] = useState(''),
    [error, setError] = useState('');
  const vision = helpers.find((x) => x.alias === alias)?.vision;
  const wantsPhoto = kind === '看图写提示词' || kind === '自由识图';
  async function ask() {
    setLoading(true);
    setError('');
    setOld(text);
    try {
      const images = vision
        ? await Promise.all([
            ...ids.map(async (x) => {
              const response = await studioFetch(src(x));
              if (!response.ok) throw new Error('图片加载失败');
              return asData(await response.blob());
            }),
            ...files.map(asData),
          ])
        : [];
      const r = await api('assist', { alias, mode: kind, text: text + '\n修改要求 ' + note, images });
      setResult(r.text);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  return (
    <Modal title="提示词助手" close={close}>
      <div className="fields">
        <label>
          辅助模型
          <select
            value={alias}
            onChange={(e) => {
              setAlias(e.target.value);
              setKind('帮我写');
            }}
          >
            {helpers.map((x) => (
              <option key={x.alias} value={x.alias}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          操作
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {['帮我写', '优化提示词', ...(vision ? ['看图写提示词', '自由识图'] : [])].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        原文或想法
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="写下一句想法或识图问题"
        />
      </label>
      <label>
        补充要求
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="保持构图，只把光线改成傍晚"
        />
      </label>
      {vision && (
        <details open={kind.includes('图') || undefined}>
          <summary>选择发送的图片 · {ids.length + files.length} / 4</summary>
          <div className="refs">
            {refs.map((x, i) => (
              <button
                className={ids.includes(x) ? 'selected' : ''}
                key={i}
                onClick={() => setIds(ids.includes(x) ? ids.filter((y) => y !== x) : [...ids, x])}
              >
                <img src={src(x, true)} />
              </button>
            ))}
          </div>
          <label>
            临时识图，不保存
            <input
              type="file"
              multiple
              accept="image/*"
              onChange={(e) => setFiles(Array.from(e.target.files || []))}
            />
          </label>
        </details>
      )}
      {result && (
        <>
          <h3>建议</h3>
          {old !== text && <p>建议基于修改前的文字</p>}
          <textarea value={result} onChange={(e) => setResult(e.target.value)} />
        </>
      )}
      {error && <strong>{error}</strong>}
      <footer>
        <button
          disabled={
            loading ||
            (wantsPhoto && !ids.length && !files.length) ||
            (vision && ids.length + files.length > 4)
          }
          onClick={ask}
        >
          {loading ? '请求中…' : result ? '重新建议' : '获取建议'}
        </button>
        <i />
        {result && (
          <button className="primary" disabled={loading} onClick={() => useText(result, old)}>
            采用建议
          </button>
        )}
      </footer>
    </Modal>
  );
}
