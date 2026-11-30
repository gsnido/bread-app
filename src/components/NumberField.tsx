import { useState } from 'react';

interface Props {
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  placeholder?: string;
  min?: number;
  className?: string;
  ariaLabel?: string;
}

const fmt = (v: number | undefined) => (v === undefined ? '' : String(v));
const parse = (s: string) => {
  const n = Number(s.replace(',', '.')); // accept "12,5" as well as "12.5"
  return s.trim() === '' || Number.isNaN(n) ? undefined : n;
};

/**
 * A number input that lets you type freely ("", "0.", "12,") without
 * the value jumping around, while still giving the parent a number.
 */
export default function NumberField({ value, onChange, placeholder, min, className, ariaLabel }: Props) {
  const [text, setText] = useState(fmt(value));
  const [prevValue, setPrevValue] = useState(value);

  // If the parent changes the value (e.g. "scale to flour"), show the new value.
  if (value !== prevValue) {
    setPrevValue(value);
    if (parse(text) !== value) setText(fmt(value));
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      className={className}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = parse(e.target.value);
        onChange(n !== undefined && min !== undefined ? Math.max(min, n) : n);
      }}
    />
  );
}
