import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import {
  attemptSignals,
  practiceSignals,
  signalCsvCells,
  type PracticeSignalTask,
  type SignalTask,
} from '../src/lib/attemptSignals.ts';
import { applyReview } from '../src/lib/signalReviews.ts';

// A task solved by typing it, which carries no mark.
const task = (over: Partial<SignalTask> = {}): SignalTask => ({
  attemptId: 'a',
  examId: 'e',
  taskId: 't1',
  order: 0,
  points: 10,
  elapsedSeconds: 3600,
  attemptScore: 10,
  status: 'AC',
  keystrokeCount: 300,
  pastedCharCount: 0,
  timeSpentSeconds: 600,
  writtenChars: 200,
  claimed: false,
  externalPastedChars: 0,
  pasteAfterLeaveCount: 0,
  leaveSeconds: 0,
  failedRunCount: 0,
  ...over,
});
const kinds = (tasks: SignalTask[], medians: [string, number][] = [['t1', 600]]) =>
  attemptSignals(tasks, new Map(medians)).map((s) => s.kind);

describe('attemptSignals', () => {
  it('marks nothing on an answer typed and solved', () => {
    expect(kinds([task()])).toEqual([]);
    expect(kinds([])).toEqual([]);
  });

  it('EXTERNAL_PASTE: long enough and a large part of the code', () => {
    expect(kinds([task({ externalPastedChars: 100 })])).toEqual(['EXTERNAL_PASTE']);
    expect(kinds([task({ externalPastedChars: 99 })])).toEqual([]);
    expect(kinds([task({ externalPastedChars: 79, writtenChars: 80 })])).toEqual([]);
  });

  it('PASTE_AFTER_LEAVE and LONG_LEAVE', () => {
    expect(kinds([task({ pasteAfterLeaveCount: 1 })])).toEqual(['PASTE_AFTER_LEAVE']);
    expect(kinds([task({ leaveSeconds: 720 })])).toEqual(['LONG_LEAVE']);
    expect(kinds([task({ leaveSeconds: 719 })])).toEqual([]);
    // A short attempt: a share alone isn't enough.
    expect(kinds([task({ elapsedSeconds: 300, leaveSeconds: 179 })])).toEqual([]);
    // Summed over the tasks.
    expect(kinds([task({ leaveSeconds: 400 }), task({ taskId: 't2', order: 1, leaveSeconds: 400, points: 0 })])).toEqual([
      'LONG_LEAVE',
    ]);
  });

  it('UNTYPED_CODE: neither keys nor pastes account for the code', () => {
    expect(kinds([task({ keystrokeCount: 59 })])).toEqual(['UNTYPED_CODE']);
    expect(kinds([task({ keystrokeCount: 60 })])).toEqual([]);
    expect(kinds([task({ keystrokeCount: 5, pastedCharCount: 90 })])).toEqual([]);
    // Dragged in: explained, and marked as a paste instead.
    expect(kinds([task({ keystrokeCount: 5, externalPastedChars: 200 })])).toEqual(['EXTERNAL_PASTE']);
    // An accepted 申告 brings code without its keys.
    expect(kinds([task({ keystrokeCount: 0, claimed: true })])).toEqual([]);
  });

  it('LOW_SCORE and COMPILE_ERROR', () => {
    expect(kinds([task({ attemptScore: 3, status: 'WA' })])).toEqual(['LOW_SCORE']);
    expect(kinds([task({ attemptScore: 4, status: 'WA' })])).toEqual([]);
    expect(kinds([task({ attemptScore: 4, status: 'CE' })])).toEqual(['COMPILE_ERROR']);
    // An exam without points has no low score.
    expect(kinds([task({ attemptScore: 0, points: 0 })])).toEqual([]);
  });

  it('STUCK: many failed runs or far more time than the class, unsolved only', () => {
    const wa = { status: 'WA', attemptScore: 4 } as const;
    expect(kinds([task({ ...wa, failedRunCount: 10 })])).toEqual(['STUCK']);
    expect(kinds([task({ failedRunCount: 10 })])).toEqual([]);
    expect(kinds([task({ ...wa, timeSpentSeconds: 1200 })])).toEqual(['STUCK']);
    expect(kinds([task({ ...wa, timeSpentSeconds: 1199 })])).toEqual([]);
    expect(kinds([task({ ...wa, timeSpentSeconds: 599 })], [['t1', 100]])).toEqual([]);
  });

  it('BARELY_WRITTEN: on half of the tasks', () => {
    const blank = (n: number) => task({ taskId: `b${n}`, order: n, status: null, writtenChars: 0, keystrokeCount: 0, points: 0 });
    expect(kinds([task(), blank(1)])).toEqual(['BARELY_WRITTEN']);
    expect(kinds([task(), task({ taskId: 't2', order: 1 }), blank(2)])).toEqual([]);
    // Submitted, but the starter as it was; a one-character fix that is right is fine.
    expect(kinds([task({ status: 'WA', attemptScore: 4, writtenChars: 0, keystrokeCount: 3 })])).toEqual(['BARELY_WRITTEN']);
    expect(kinds([task({ writtenChars: 1, keystrokeCount: 3 })])).toEqual([]);
  });

  it('names the tasks and the figures', () => {
    const signals = attemptSignals(
      [task({ pasteAfterLeaveCount: 2 }), task({ taskId: 't3', order: 2, pasteAfterLeaveCount: 1, status: 'CE' })],
      new Map(),
    );
    expect(signals[0]).toEqual({
      kind: 'PASTE_AFTER_LEAVE',
      taskIds: ['t1', 't3'],
      detail: '問1（2回）、問3（1回）',
      reviewed: false,
    });
    const [check, support] = signalCsvCells({ signals, signalReview: null });
    expect(check).toBe('画面に戻った直後の貼り付け：問1（2回）、問3（1回）');
    expect(support).toContain('コンパイルエラーのまま提出：問3');
  });
});

describe('applyReview', () => {
  it('is done with a mark once every task it is about was looked into', () => {
    const paste = { kind: 'EXTERNAL_PASTE' as const, taskIds: ['t1', 't2'], detail: '', reviewed: false };
    const low = { kind: 'LOW_SCORE' as const, taskIds: [], detail: '', reviewed: false };
    const reviewed = (keys: string[]) => applyReview([paste, low], keys).map((s) => s.reviewed);
    expect(reviewed([])).toEqual([false, false]);
    expect(reviewed(['EXTERNAL_PASTE:t1', 'STUCK:t2'])).toEqual([false, false]);
    expect(reviewed(['EXTERNAL_PASTE:t1', 'EXTERNAL_PASTE:t2', 'LOW_SCORE:'])).toEqual([true, true]);
  });
});

describe('practiceSignals', () => {
  const work = (over: Partial<PracticeSignalTask> = {}): PracticeSignalTask => ({
    examId: 'e',
    studentId: 's',
    taskId: 't1',
    order: 0,
    submissionCount: 1,
    solved: true,
    lastStatus: 'AC',
    writtenChars: 200,
    externalPastedChars: 0,
    pasteAfterLeaveCount: 0,
    failedRunCount: 0,
    ...over,
  });
  const none = { submissionCount: 0, solved: false, lastStatus: null, writtenChars: 0 } as const;
  const kindsOf = (over: Partial<PracticeSignalTask>) => practiceSignals([work(over)]).map((s) => s.kind);

  it('pastes: what was submitted, and pastes after coming back', () => {
    expect(kindsOf({})).toEqual([]);
    expect(kindsOf({ externalPastedChars: 100 })).toEqual(['EXTERNAL_PASTE']);
    expect(kindsOf({ ...none, externalPastedChars: 100 })).toEqual([]);
    expect(kindsOf({ pasteAfterLeaveCount: 1 })).toEqual(['PASTE_AFTER_LEAVE']);
  });

  it('stuck by submissions or runs, also without any submission; not once solved', () => {
    expect(kindsOf({ solved: false, lastStatus: 'WA', submissionCount: 3 })).toEqual(['STUCK']);
    expect(kindsOf({ solved: false, lastStatus: 'WA', submissionCount: 2 })).toEqual([]);
    expect(kindsOf({ ...none, failedRunCount: 10 })).toEqual(['STUCK']);
    expect(kindsOf({ submissionCount: 9, failedRunCount: 30 })).toEqual([]);
  });

  it('a compile error left as the latest submission', () => {
    expect(kindsOf({ solved: false, lastStatus: 'CE' })).toEqual(['COMPILE_ERROR']);
    expect(kindsOf({ solved: true, lastStatus: 'CE' })).toEqual([]);
  });
});
