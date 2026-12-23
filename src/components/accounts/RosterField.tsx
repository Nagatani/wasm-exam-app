import { useId } from 'react';
import { FileLoadButton } from '../FileLoadButton';
import type { Roster } from '../../lib/roster';

const SHOWN_ROWS = 5;

/**
 * A roster to paste or load from a file, with what was read from it: the
 * number of students, the first of them, and every line left out with the
 * reason — so nobody is missed silently.
 */
export function RosterField({
  label,
  help,
  placeholder,
  value,
  onChange,
  roster,
}: {
  label: string;
  help: string;
  placeholder?: string;
  value: string;
  onChange: (text: string) => void;
  // `value` as readRoster() reads it.
  roster: Roster;
}) {
  const id = useId();
  const { rows, problems, extraColumns } = roster;
  return (
    <div>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <p id={`${id}-help`} className="mb-2 text-xs text-muted">
        {help}
      </p>
      <textarea
        id={id}
        rows={5}
        className="input input--sm w-full font-mono"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={`${id}-help ${id}-preview`}
      />
      <div className="mt-2">
        <FileLoadButton onLoaded={onChange} />
      </div>
      <div id={`${id}-preview`} role="status" className="mt-2 text-xs">
        {value.trim() !== '' && (
          <>
            <p className="text-muted">
              <span className="font-bold text-default">{rows.length}名</span>を読み取りました
              {rows.length > 0 &&
                `：${rows
                  .slice(0, SHOWN_ROWS)
                  .map((r) => `${r.studentNumber} ${r.displayName}`.trim())
                  .join('、')}${rows.length > SHOWN_ROWS ? ' …' : ''}`}
            </p>
            {extraColumns && <p className="text-muted">使うのは先頭の2列（学籍番号・氏名）だけです。3列目以降は無視します。</p>}
          </>
        )}
        {problems.length > 0 && (
          <div className="callout callout--caution mt-2">
            <p className="font-bold">次の {problems.length} 行は登録されません</p>
            <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto">
              {problems.map((p) => (
                <li key={p.line}>
                  {p.line}行目：{p.reason} <code className="break-all font-mono text-muted">{p.text}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
