import {
  SIGNAL_GROUP_LABEL,
  signalHelp,
  SIGNALS,
  type AttemptSignal,
  type SignalGroup,
  type SignalKind,
} from '../../shared/attemptSignals.js';
import { signalCounts, signalsOf, SIGNAL_GROUPS } from '../lib/attemptSignalsView';
import type { SignalFilter } from '../lib/examResultsView';
import { HelpPopover } from './HelpPopover';

// 気になる点 (shared/attemptSignals.js) for teachers: 要確認 = the answer may
// not be the student's own work, 支援 = they may need help. Shared by an
// exam's results, 成績一覧 and a student's record.

const BADGE: Record<SignalGroup, string> = { CHECK: 'badge--warning', SUPPORT: 'badge--accent' };

/** A table cell's form: a badge per group, what it is about as a tooltip. */
export function SignalBadges({ signals }: { signals: AttemptSignal[] }) {
  return SIGNAL_GROUPS.map((group) => {
    const own = signalsOf(signals, group);
    if (own.length === 0) return null;
    const text = own.map((s) => `${SIGNALS[s.kind].label}：${s.detail}`).join('\n');
    return (
      <span key={group} className={`badge ${BADGE[group]} relative mr-1 text-xs`} title={text}>
        {SIGNAL_GROUP_LABEL[group]}
        <span aria-hidden="true"> {own.length}</span>
        <span className="sr-only">：{text}</span>
      </span>
    );
  });
}

/** Every mark of one attempt with its figures. */
export function SignalList({ signals, label }: { signals: AttemptSignal[]; label: string }) {
  if (signals.length === 0) return null;
  return (
    <ul aria-label={label} className="space-y-1 text-xs">
      {SIGNAL_GROUPS.flatMap((group) =>
        signalsOf(signals, group).map((s) => (
          <li key={s.kind}>
            <span className={`badge ${BADGE[group]} mr-1`}>{SIGNAL_GROUP_LABEL[group]}</span>
            <span className="font-bold">{SIGNALS[s.kind].label}</span>
            <span className="text-muted">：{s.detail}</span>
          </li>
        )),
      )}
    </ul>
  );
}

/** How many students carry each mark; a press shows only them. */
export function SignalOverview({
  students,
  value,
  onChange,
}: {
  students: { signals: AttemptSignal[] }[];
  value: SignalFilter;
  onChange: (signal: SignalFilter) => void;
}) {
  const counts = signalCounts(students);
  const chip = (key: SignalGroup | SignalKind, label: string, bold = false) => (
    <button
      key={key}
      type="button"
      aria-pressed={value === key}
      disabled={counts[key] === 0 && value !== key}
      onClick={() => onChange(value === key ? 'all' : key)}
      className={`btn btn--sm ${value === key ? 'btn--primary' : ''} ${bold ? 'font-bold' : ''}`}
    >
      {label} {counts[key]}人
    </button>
  );
  return (
    <div role="group" aria-label="気になる点で絞り込み" className="card card--compact mb-3 space-y-2">
      <h3 className="card__title">気になる点</h3>
      <p className="text-xs text-muted">
        操作の記録と採点結果から自動で付けた目安です。不正の証拠ではなく、得点にも影響しません。提出コードを読み、本人に確かめてから判断してください。
      </p>
      {SIGNAL_GROUPS.map((group) => (
        <div key={group} className="flex flex-wrap items-center gap-2 text-xs">
          {chip(group, SIGNAL_GROUP_LABEL[group], true)}
          <HelpPopover label={`${SIGNAL_GROUP_LABEL[group]}の付く条件`} text={signalHelp(group)} />
          {(Object.keys(SIGNALS) as SignalKind[])
            .filter((kind) => SIGNALS[kind].group === group && (counts[kind] > 0 || value === kind))
            .map((kind) => chip(kind, SIGNALS[kind].label))}
        </div>
      ))}
    </div>
  );
}
