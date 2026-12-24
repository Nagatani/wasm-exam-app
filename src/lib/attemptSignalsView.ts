import { SIGNALS, type AttemptSignal, type SignalGroup, type SignalKind } from '../../shared/attemptSignals.js';

// 気になる点 (shared/attemptSignals.js) as the teacher's pages count and filter them.

export const SIGNAL_GROUPS: SignalGroup[] = ['CHECK', 'SUPPORT'];
export const SIGNAL_KINDS = Object.keys(SIGNALS) as SignalKind[];

/** Marks still to look into, by group or kind; REVIEWED = those 確認済み. */
type SignalKey = SignalGroup | SignalKind | 'REVIEWED';
export type SignalFilter = 'all' | SignalKey;

const KEYS: SignalKey[] = [...SIGNAL_GROUPS, ...SIGNAL_KINDS, 'REVIEWED'];

export function signalFilterFromParam(value: string | null): SignalFilter {
  return KEYS.find((key) => key === value) ?? 'all';
}

/** The group's marks not yet 確認済み. */
export function openSignals(signals: AttemptSignal[], group: SignalGroup): AttemptSignal[] {
  return signals.filter((s) => !s.reviewed && SIGNALS[s.kind].group === group);
}

export function hasSignal(signals: AttemptSignal[], wanted: SignalFilter): boolean {
  if (wanted === 'all') return true;
  if (wanted === 'REVIEWED') return signals.some((s) => s.reviewed);
  return signals.some((s) => !s.reviewed && (s.kind === wanted || SIGNALS[s.kind].group === wanted));
}

/** How many students carry each of them. */
export function signalCounts(students: { signals: AttemptSignal[] }[]): Record<SignalKey, number> {
  return Object.fromEntries(
    KEYS.map((key) => [key, students.filter((s) => hasSignal(s.signals, key)).length]),
  ) as Record<SignalKey, number>;
}

/** The column's sort value: marks still to look into; null without any mark. */
export function signalSortValue(signals: AttemptSignal[]): number | null {
  return signals.length > 0 ? signals.filter((s) => !s.reviewed).length : null;
}
