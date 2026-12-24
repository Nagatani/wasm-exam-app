export type SignalGroup = 'CHECK' | 'SUPPORT';
export type SignalKind =
  | 'EXTERNAL_PASTE'
  | 'PASTE_AFTER_LEAVE'
  | 'UNTYPED_CODE'
  | 'LONG_LEAVE'
  | 'SEVERAL_DEVICES'
  | 'SHARED_DEVICE'
  | 'OTHER_NETWORK'
  | 'LOW_SCORE'
  | 'STUCK'
  | 'COMPILE_ERROR'
  | 'BARELY_WRITTEN';

/** One mark on an attempt. */
export interface AttemptSignal {
  kind: SignalKind;
  /** The tasks it is about; empty = the attempt as a whole. */
  taskIds: string[];
  /** The figures behind it, in words (which task, how much). */
  detail: string;
  /** 確認済み: a teacher has looked into it. */
  reviewed: boolean;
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
  classMinStudents: number;
  networkShare: number;
  sharedDeviceMaxShare: number;
  lowScoreRate: number;
  stuckFailedRuns: number;
  stuckMinSeconds: number;
  stuckMedianFactor: number;
  stuckSubmissions: number;
  barelyChars: number;
  barelyKeystrokes: number;
  barelyTaskShare: number;
};
export declare const SIGNAL_GROUP_LABEL: Record<SignalGroup, string>;
export declare const SIGNALS: Record<SignalKind, { group: SignalGroup; label: string; help: string; practiceHelp?: string }>;
export declare function signalHelp(group: SignalGroup, practice?: boolean): string;
export declare function signalKeys(signal: Pick<AttemptSignal, 'kind' | 'taskIds'>): string[];
