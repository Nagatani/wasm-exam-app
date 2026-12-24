import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  activityAttention,
  activitySummaryParts,
  classifyPaste,
  editorCopyText,
  enqueue,
  formatSeconds,
  LeaveTracker,
  MIN_LEAVE_MS,
  RecentCopies,
  takeReport,
  type PendingActivityEvent,
} from './activityTracker.ts';

describe('RecentCopies / classifyPaste', () => {
  it('a paste of text copied in the page is internal, anything else external', () => {
    const recent = new RecentCopies();
    recent.remember('int x = 1;');
    assert.equal(classifyPaste('int x = 1;', recent), 'PASTE_INTERNAL');
    assert.equal(classifyPaste('int y = 2;', recent), 'PASTE_EXTERNAL');
  });

  it('ignores the platform line endings', () => {
    const recent = new RecentCopies();
    recent.remember('a\r\nb');
    assert.equal(classifyPaste('a\nb', recent), 'PASTE_INTERNAL');
  });

  it('keeps only the latest copies', () => {
    const recent = new RecentCopies(2);
    recent.remember('a');
    recent.remember('b');
    recent.remember('a'); // moves to the front again
    recent.remember('c');
    assert.equal(recent.has('a'), true);
    assert.equal(recent.has('b'), false);
    assert.equal(recent.has('c'), true);
  });
});

describe('editorCopyText', () => {
  it('joins the selected texts', () => {
    assert.equal(editorCopyText(['ab', 'cd'], ['x', 'y']), 'ab\ncd');
  });

  it('copies the whole lines when nothing is selected', () => {
    assert.equal(editorCopyText(['', ''], ['line1', 'line2']), 'line1\nline2\n');
  });
});

describe('LeaveTracker', () => {
  it('records one absence from leaving until back, however many signals', () => {
    const t = new LeaveTracker();
    t.leave(1000);
    t.leave(1500); // hidden after blur: still the same absence
    assert.equal(t.away, true);
    assert.deepEqual(t.back(66_000), { type: 'LEAVE', at: 1000, seconds: 65 });
    assert.equal(t.away, false);
    assert.equal(t.back(70_000), null);
  });

  it('drops an absence shorter than the minimum', () => {
    const t = new LeaveTracker();
    t.leave(0);
    assert.equal(t.back(MIN_LEAVE_MS - 1), null);
  });
});

describe('enqueue / takeReport', () => {
  const ev = (at: number): PendingActivityEvent => ({ type: 'COPY', at, chars: 3 });

  it('lets the oldest go past the cap', () => {
    let q: PendingActivityEvent[] = [];
    for (let i = 0; i < 5; i++) q = enqueue(q, ev(i), 3);
    assert.deepEqual(
      q.map((e) => e.at),
      [2, 3, 4],
    );
  });

  it('sends the front of the queue with how long ago each happened', () => {
    const q = [ev(1000), ev(2000), { type: 'LEAVE' as const, at: 3000, seconds: 5 }];
    const { report, sent, rest } = takeReport(q, 10_000, 2);
    assert.deepEqual(report, [
      { type: 'COPY', ago: 9000, chars: 3 },
      { type: 'COPY', ago: 8000, chars: 3 },
    ]);
    assert.equal(sent.length, 2);
    assert.deepEqual(rest, [{ type: 'LEAVE', at: 3000, seconds: 5 }]);
  });

  it('never reports a negative ago (a clock that went back)', () => {
    assert.equal(takeReport([ev(5000)], 4000).report[0]!.ago, 0);
  });
});

describe('teacher summary', () => {
  const zero = {
    copyCount: 0,
    cutCount: 0,
    pageCopyCount: 0,
    internalPasteCount: 0,
    externalPasteCount: 0,
    externalPastedChars: 0,
    leaveCount: 0,
    leaveSeconds: 0,
    runCount: 0,
    failedRunCount: 0,
    pasteAfterLeaveCount: 0,
  };

  it('lists the notable items first and leaves zeros out', () => {
    const parts = activitySummaryParts({
      ...zero,
      copyCount: 2,
      externalPasteCount: 1,
      externalPastedChars: 120,
      leaveCount: 3,
      leaveSeconds: 250,
    });
    assert.deepEqual(parts, [
      { text: '外部からの貼り付け 1回（120字）', notable: true },
      { text: '画面を離れた 3回（計4分10秒）', notable: true },
      { text: 'エディタ内のコピー・切り取り 2回', notable: false },
    ]);
    assert.deepEqual(activitySummaryParts(zero), []);
    assert.deepEqual(activitySummaryParts({ ...zero, runCount: 5, failedRunCount: 4 }), [
      { text: '実行 5回（うち正解以外 4回）', notable: false },
    ]);
  });

  it('sorts by the notable counts', () => {
    assert.equal(activityAttention(null), null);
    assert.equal(activityAttention({ ...zero, copyCount: 9, leaveCount: 2, pageCopyCount: 1 }), 3);
  });

  it('formats durations', () => {
    assert.equal(formatSeconds(5), '5秒');
    assert.equal(formatSeconds(65), '1分05秒');
    assert.equal(formatSeconds(3725), '1時間02分');
  });
});
