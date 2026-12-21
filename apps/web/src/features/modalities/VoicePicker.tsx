import React, { useLayoutEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import type { StudioVoice } from '@gateway/contracts/voices';
import type { Entry } from '@gateway/contracts/catalog';

type Filter = 'languages' | 'styles' | 'parameters';
const empty = { languages: '', styles: '', parameters: '' };

function attributes(v: StudioVoice, key: Filter) {
  if (key !== 'parameters') return v[key];
  const l = v.limits;
  if ('realtime' in l)
    return [
      l.inputRate / 1000 + ' kHz 输入',
      l.outputRate / 1000 + ' kHz 输出',
      ...(l.realtime.modes.includes('auto') ? ['自动断句'] : []),
      ...(l.realtime.interrupt ? ['打断'] : []),
    ];
  const { speech, speech_stream } = l;
  return [
    ...(speech_stream ? ['流式合成'] : []),
    ...(l.speed ? ['语速'] : []),
    ...(speech.volume ? ['音量'] : []),
    ...(speech.pitch ? ['音调'] : []),
    ...(speech.maxInstructionsLength ? ['朗读指令'] : []),
    ...speech.formats.flatMap((f) => [
      ...(f.format ? [f.format.toUpperCase()] : []),
      ...f.sampleRates.map((n) => n / 1000 + ' kHz'),
    ]),
  ];
}
const ref = (v?: StudioVoice) => (v?.kind === 'speech' ? v.targetRef : undefined);
const fields = ['languages', 'styles', 'parameters'] as const;
const labels = { languages: '语言', styles: '风格', parameters: '参数能力' };

export function useVoicePicker(entry: Entry | undefined, voices: StudioVoice[], busy: boolean) {
  const [filters, filter] = useState(empty);
  const [selection, select] = useState<StudioVoice>();
  const [invalid, invalidate] = useState(false);
  const [rejected, setRejected] = useState<string>();
  const options = voices.filter((v) => v.alias === entry?.alias && v.kind === entry.kind);
  const first = options[0];
  const matches = (v: StudioVoice, next = filters) =>
    fields.every((k) => !next[k] || attributes(v, k).includes(next[k]));
  const results = options.filter((v) => matches(v));
  const chosen = results.find(
    (v) =>
      v.id === selection?.id &&
      v.alias === selection.alias &&
      v.kind === selection.kind &&
      ref(v) === ref(selection),
  );

  const previous = useRef<StudioVoice | undefined>(undefined);
  // 初次进入、显式切模、设置中调整默认顺序时展示首项。失效或换站时须重新选音。
  useLayoutEffect(() => {
    if (busy) return;
    const old = previous.current;
    previous.current = first;
    if (!first) {
      if (selection) {
        select(undefined);
        invalidate(true);
      }
      return;
    }
    const changedModel = old && old.alias !== first.alias;
    if (rejected && ref(first) === rejected) {
      select(undefined);
      invalidate(true);
      return;
    }
    const reordered = old && old.id !== first.id && options.some((v) => v.id === old.id);
    if (
      (!old && !invalid) ||
      changedModel ||
      (reordered && selection && options.some((v) => v.id === selection.id))
    ) {
      filter(empty);
      select(first);
      // 新默认可展示，但目标标识变更时，先等用户确认，再允许发送旧草稿。
      invalidate(!!reordered && !changedModel && ref(selection) !== ref(first));
    } else if (selection && !chosen) {
      select(undefined);
      invalidate(true);
    }
  }, [entry?.alias, voices, busy]);

  function apply(next: typeof filters) {
    filter(next);
    if (chosen && !matches(chosen, next)) select(undefined);
  }
  function reject() {
    select(undefined);
    invalidate(true);
    setRejected(ref(chosen));
  }
  const stale = !!rejected && rejected === ref(first);
  return {
    chosen,
    results,
    options,
    filters,
    invalid,
    stale,
    apply,
    reject,
    choose(id: string) {
      setRejected(undefined);
      select(results.find((v) => v.id === id));
      invalidate(false);
    },
  };
}

type Picker = ReturnType<typeof useVoicePicker>;
export function VoiceSelect({ picker, busy }: { picker: Picker; busy: boolean }) {
  const { chosen, results } = picker;
  return (
    <select
      aria-label="选择音色"
      value={chosen?.id ?? ''}
      disabled={busy || picker.stale || !results.length}
      onChange={(e) => picker.choose(e.target.value)}
    >
      {!chosen && (
        <option value="" disabled>
          {results.length ? '请选择音色' : '没有匹配音色'}
        </option>
      )}
      {results.map((v) => (
        <option key={v.id} value={v.id}>
          {v.name}
        </option>
      ))}
    </select>
  );
}

export function VoiceFilters({
  picker,
  busy,
  refresh,
  realtime,
}: {
  picker: Picker;
  busy: boolean;
  refresh: () => void;
  realtime: boolean;
}) {
  const { options, results, filters, chosen, invalid, apply } = picker;
  return (
    <section className="voiceFilters" aria-label="音色筛选">
      <div className="soundOptions">
        {fields.map((k) => {
          const values = [...new Set(options.flatMap((v) => attributes(v, k)))];
          return (
            <label key={k}>
              {labels[k]}
              <select
                aria-label={labels[k]}
                value={filters[k]}
                disabled={busy || (!filters[k] && !values.length)}
                onChange={(e) => apply({ ...filters, [k]: e.target.value })}
              >
                <option value="">{values.length ? '全部' : '暂无资料'}</option>
                {filters[k] && !values.includes(filters[k]) && <option>{filters[k]}</option>}
                {values.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          );
        })}
        <span aria-live="polite">
          {results.length} / {options.length} 个音色
        </span>
        <button
          disabled={busy || !Object.values(filters).some(Boolean)}
          onClick={() => apply(empty)}
        >
          清除筛选
        </button>
        <button disabled={busy} onClick={refresh} title="刷新音色目录" aria-label="刷新音色目录">
          <RotateCw />
        </button>
      </div>
      <p>
        {!options.length ? (
          '音色目录不可用，请刷新。'
        ) : !results.length ? (
          '没有符合全部条件的音色，请清除筛选。'
        ) : invalid && chosen ? (
          <>
            发送目标已变化，请核对模型和新默认音色 {chosen.id}。
            <button className="ink" disabled={busy} onClick={() => picker.choose(chosen.id)}>
              确认当前音色
            </button>
          </>
        ) : invalid ? (
          picker.stale ? (
            '发送目标已失效，请刷新目录再选择音色。'
          ) : (
            '发送目标或音色已变化，请重新选择音色。'
          )
        ) : !chosen ? (
          '请在上方选择匹配的音色。'
        ) : (
          <>
            <b>{chosen.id}</b> · {chosen.languages.slice(0, 3).join('、') || '语言未知'}
            {chosen.languages.length > 3 && (
              <span title={chosen.languages.join('、')}>等 {chosen.languages.length} 种</span>
            )}
            {' · '}
            {chosen.styles.join('、') || '风格未知'}
            {' · '}
            {chosen.limitsSource === 'model' ? '仅有模型参数依据' : '已核对音色参数'}
          </>
        )}
        {realtime && ' · 仅用于实时会话，无法用文本试听'}
      </p>
    </section>
  );
}
