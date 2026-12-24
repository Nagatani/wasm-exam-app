import { SIGNALS, type AttemptSignal, type SignalGroup, type SignalKind } from '../../shared/attemptSignals.js';

// 気になる点 (shared/attemptSignals.js) as the teacher's pages count and filter them.

export const SIGNAL_GROUPS: SignalGroup[] = ['CHECK', 'SUPPORT'];

export function signalsOf(signals: AttemptSignal[], group: SignalGroup): AttemptSignal[] {
  return signals.filter((s) => SIGNALS[s.kind].group === group);
}

/** Whether one of the marks is of this kind, or of this group. */
export function hasSignal(signals: AttemptSignal[], wanted: SignalGroup | SignalKind): boolean {
  return signals.some((s) => s.kind === wanted || SIGNALS[s.kind].group === wanted);
}

/** How many students carry each kind, and any of each group. */
export function signalCounts(students: { signals: AttemptSignal[] }[]): Record<SignalGroup | SignalKind, number> {
  const keys = [...SIGNAL_GROUPS, ...(Object.keys(SIGNALS) as SignalKind[])];
  return Object.fromEntries(
    keys.map((key) => [key, students.filter((s) => hasSignal(s.signals, key)).length]),
  ) as Record<SignalGroup | SignalKind, number>;
}
