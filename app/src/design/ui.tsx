import { useState, type ReactNode } from 'react';
import { formatNumber, fromSI, parseQuantity, type Dimension } from '@tbx/core';

interface NumFieldProps {
  /** SI value */
  value: number;
  dim: Dimension;
  /** Display unit; typing another unit of the same kind converts it */
  unit: string;
  onChange: (si: number) => void;
  sig?: number;
  min?: number;
  /** Exclusive lower bound */
  above?: number;
  label?: string;
}

/** Numeric input that shows a unit and accepts typed units ("25 mm", "1 in", "3/8"). */
export function NumField({ value, dim, unit, onChange, sig = 5, min, above, label }: NumFieldProps) {
  const shown = formatNumber(fromSI(value, unit, dim), sig);
  // `draft` is what the person is typing; null means the field simply mirrors the value.
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);

  const apply = () => {
    if (draft === null) return;
    try {
      const { si } = parseQuantity(draft, dim, unit);
      if ((min !== undefined && si < min) || (above !== undefined && !(si > above))) throw new Error('range');
      setDraft(null);
      setBad(false);
      if (si !== value) onChange(si);
    } catch {
      setBad(true); // keep what was typed so it can be corrected
    }
  };
  return (
    <span className={`field${bad ? ' bad' : ''}`} title={bad ? 'Enter a valid number' : undefined}>
      <input
        aria-label={label} inputMode="decimal" value={draft ?? shown} aria-invalid={bad}
        onFocus={(e) => { if (draft === null) setDraft(shown); const el = e.currentTarget; requestAnimationFrame(() => { if (document.activeElement === el) el.select(); }); }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(null); setBad(false); const el = e.currentTarget; requestAnimationFrame(() => el.blur()); } }}
      />
      {unit && <span className="unit">{unit}</span>}
    </span>
  );
}

export function PlainNumField({ value, onChange, min, label, integer }: { value: number; onChange: (v: number) => void; min?: number; label?: string; integer?: boolean }) {
  return <NumField value={value} dim="ratio" unit="" onChange={(v) => onChange(integer ? Math.round(v) : v)} min={min} label={label} />;
}

export function TextField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <span className="field">
      <input aria-label={label} style={{ fontFamily: 'var(--ui)' }} value={draft ?? value} onFocus={() => setDraft(value)} onChange={(e) => setDraft(e.target.value)}
        onBlur={() => { if (draft !== null && draft !== value) onChange(draft); setDraft(null); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
    </span>
  );
}

export function SelectField<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; group?: string }[]; onChange: (v: T) => void; label?: string }) {
  const groups = [...new Set(options.map((o) => o.group ?? ''))];
  return (
    <span className="field">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {groups.map((g) => g === ''
          ? options.filter((o) => !o.group).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)
          : <optgroup key={g} label={g}>{options.filter((o) => o.group === g).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>)}
      </select>
    </span>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="group">
      {options.map((o) => <button key={o.value} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

export function ReadOnly({ value, unit }: { value: string; unit?: string }) {
  return <span className="ro"><span>{value}</span>{unit && <i>{unit}</i>}</span>;
}

export function PanelHead({ title, note }: { title: ReactNode; note?: ReactNode }) {
  return <div className="phead"><span className="title">{title}</span>{note && <span>{note}</span>}</div>;
}

export type Verdict = 'pass' | 'low' | 'fail';

/** One check: name, value, and a utilisation bar with a tick at the allowed level. */
export function CheckRow({ name, value, sub, verdict, used, allowed }: { name: string; value: string; sub?: string; verdict: Verdict; used: number; allowed?: number }) {
  return (
    <div className={`chk ${verdict}`}>
      <span>{name}</span><span className="v">{value}</span>
      {sub && <span className="sub">{sub}</span>}
      <div className="bar"><i style={{ width: `${Math.max(2, Math.min(100, used * 100))}%` }} />{allowed !== undefined && <u style={{ left: `${Math.min(100, allowed * 100)}%` }} />}</div>
    </div>
  );
}
