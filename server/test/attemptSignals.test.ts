import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import { attemptSignals, signalsText, type SignalTask } from '../src/lib/attemptSignals.ts';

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
    expect(signals[0]).toEqual({ kind: 'PASTE_AFTER_LEAVE', detail: '問1（2回）、問3（1回）' });
    expect(signalsText(signals, 'CHECK')).toBe('画面に戻った直後の貼り付け：問1（2回）、問3（1回）');
    expect(signalsText(signals, 'SUPPORT')).toContain('コンパイルエラーのまま提出：問3');
  });
});
