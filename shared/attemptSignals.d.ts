export type SignalGroup = 'CHECK' | 'SUPPORT';
export type SignalKind =
  | 'EXTERNAL_PASTE'
  | 'PASTE_AFTER_LEAVE'
  | 'UNTYPED_CODE'
  | 'LONG_LEAVE'
  | 'LOW_SCORE'
  | 'STUCK'
  | 'COMPILE_ERROR'
  | 'BARELY_WRITTEN';

/** One mark on an attempt. */
export interface AttemptSignal {
  kind: SignalKind;
  /** The figures behind it, in words (which task, how much). */
  detail: string;
}

export declare const SIGNAL_LIMITS: {
  pasteMinChars: number;
  pasteShare: number;
  returnPasteMinChars: number;
  returnPasteSeconds: number;
  untypedMinChars: number;
  untypedShare: number;
  leaveMinSeconds: number;
  leaveShare: number;
  lowScoreRate: number;
  stuckFailedRuns: number;
  stuckMinSeconds: number;
  stuckMedianFactor: number;
  barelyChars: number;
  barelyKeystrokes: number;
  barelyTaskShare: number;
};
export declare const SIGNAL_GROUP_LABEL: Record<SignalGroup, string>;
export declare const SIGNALS: Record<SignalKind, { group: SignalGroup; label: string; help: string }>;
export declare function signalHelp(group: SignalGroup): string;
