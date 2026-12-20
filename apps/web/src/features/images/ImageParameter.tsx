import React, { useId, useLayoutEffect, useRef, useState } from 'react';

export function displayOption(value: string | number) {
  return value === 'auto' || value === '自动' ? '自适应' : value;
}

type Props<T extends string | number> = {
  label: string;
  options: T[];
  value: T | undefined;
  choose: (option: T) => void;
};

export function ImageParameter<T extends string | number>({
  label,
  options,
  value,
  choose,
}: Props<T>) {
  const name = useId();
  const measure = useRef<HTMLDivElement>(null);
  const [collapsed, collapse] = useState(false);
  const multiple = options.length > 1;
  const valid = value !== undefined && options.includes(value);
  // 测量同字体的整行，包含间距和选中态字重，不用当前控件的宽度反推。
  useLayoutEffect(() => {
    const row = measure.current;
    if (!row) return;
    const strip = row.firstElementChild!;
    const resize = () => collapse(strip.getBoundingClientRect().width > row.clientWidth);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(row);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [options]);

  if (!options.length) return null;
  const fixed = options[0];
  if (!multiple)
    return (
      <div className="parameter fixed">
        <b>{label}</b>
        <span>
          {displayOption(fixed)}
          {typeof fixed === 'number' && ' 张'}
        </span>
        <small>固定</small>
      </div>
    );
  return (
    <div className={'parameter' + (collapsed ? ' collapsed' : '')}>
      <b>{label}</b>
      <div ref={measure} className="fitProbe" aria-hidden="true">
        <div>
          {options.map((x) => (
            <span key={x}>{displayOption(x)}</span>
          ))}
        </div>
      </div>
      {collapsed ? (
        <select
          aria-label={label}
          title={value == null ? '' : String(displayOption(value))}
          value={valid ? value : ''}
          onChange={(e) => {
            const match = options.find((x) => String(x) === e.currentTarget.value);
            if (match !== undefined) choose(match);
          }}
        >
          {!valid && (
            <option disabled value="">
              请重新选择
            </option>
          )}
          {options.map((x) => (
            <option key={x} value={x}>
              {displayOption(x)}
            </option>
          ))}
        </select>
      ) : (
        <div className="choices" role="radiogroup" aria-label={label}>
          {options.map((x) => (
            <label key={x}>
              <input
                type="radio"
                name={name}
                value={x}
                checked={value === x}
                onChange={() => choose(x)}
              />
              <span>{displayOption(x)}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
