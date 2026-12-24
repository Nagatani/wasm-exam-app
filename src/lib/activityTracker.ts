// 操作の記録 on the student task pages (exam and practice): which copies,
// cuts, pastes and absences from the page happened, kept until the next
// report (hooks/useActivityLog.ts sends them; server/src/lib/activityLog.ts
// stores them). Pure, so the rules are unit-tested without a DOM.
//
// What a browser can see is limited, and the teacher's help text says so:
// a copy made in another application, a second device, or a page opened
// beside this one without leaving it are invisible here.

import type { ActivityEventType, SubmissionOverallStatus } from '../types/exam';

export type { ActivityEventType };

export interface PendingActivityEvent {
  type: ActivityEventType;
  /** Device time (ms) the event happened; for LEAVE, when the page was left. */
  at: number;
  chars?: number;
  seconds?: number;
  /** RUN only: the verdict shown. */
  status?: SubmissionOverallStatus;
}

/** The wire form: `ago` instead of a time, so the server's clock dates it. */
export interface ActivityReportEvent {
  type: ActivityEventType;
  ago: number;
  chars?: number;
  seconds?: number;
  status?: SubmissionOverallStatus;
}

/** Events in one report (the server's limit). */
const ACTIVITY_REPORT_MAX = 100;
/** Events waiting to be sent; past this the oldest are let go. */
const ACTIVITY_QUEUE_MAX = 1000;
/** An absence shorter than this isn't recorded (a stray focus change). */
export const MIN_LEAVE_MS = 1000;
/** Texts copied in this page that a paste is compared against. */
const RECENT_COPIES_MAX = 20;

/** Clipboard text compared the same however the platform ends its lines. */
function normalizeClipText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/**
 * The last few texts copied (or cut) inside the app, to tell a paste of
 * something the student copied from this page from one brought in from
 * elsewhere. Kept across the SPA's task pages, not across reloads.
 */
export class RecentCopies {
  private readonly texts: string[] = [];
  private readonly max: number;

  constructor(max: number = RECENT_COPIES_MAX) {
    this.max = max;
  }

  remember(text: string): void {
    const t = normalizeClipText(text);
    if (!t) return;
    const i = this.texts.indexOf(t);
    if (i >= 0) this.texts.splice(i, 1);
    this.texts.push(t);
    if (this.texts.length > this.max) this.texts.shift();
  }

  has(text: string): boolean {
    return this.texts.includes(normalizeClipText(text));
  }
}

/** Whether a paste brought in text copied in this page or from elsewhere. */
export function classifyPaste(text: string, recent: RecentCopies): 'PASTE_INTERNAL' | 'PASTE_EXTERNAL' {
  return recent.has(text) ? 'PASTE_INTERNAL' : 'PASTE_EXTERNAL';
}

/**
 * What Monaco copies: the selections' text, joined by line breaks, or — when
 * every selection is empty (emptySelectionClipboard) — the cursors' whole
 * lines, each with its line break.
 */
export function editorCopyText(selected: string[], cursorLines: string[]): string {
  if (selected.some((s) => s.length > 0)) return selected.join('\n');
  return cursorLines.map((l) => `${l}\n`).join('');
}

/**
 * Leaving the page (another tab, another application) and coming back. The
 * window's blur and the document's hidden state both start an absence; the
 * first sign of being back (focus, or visible with focus) ends it.
 */
export class LeaveTracker {
  private leftAt: number | null = null;

  /** The page was left (idempotent while away). */
  leave(now: number): void {
    if (this.leftAt === null) this.leftAt = now;
  }

  /** The student came back: the absence as an event, or null if too short / none. */
  back(now: number): PendingActivityEvent | null {
    if (this.leftAt === null) return null;
    const at = this.leftAt;
    this.leftAt = null;
    const ms = now - at;
    if (ms < MIN_LEAVE_MS) return null;
    return { type: 'LEAVE', at, seconds: Math.round(ms / 1000) };
  }

  get away(): boolean {
    return this.leftAt !== null;
  }
}

/** Appends to a queue, letting the oldest go past `max` (pure). */
export function enqueue(
  queue: PendingActivityEvent[],
  event: PendingActivityEvent,
  max: number = ACTIVITY_QUEUE_MAX,
): PendingActivityEvent[] {
  const next = [...queue, event];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** The next report from the queue's front and what stays queued (pure). */
export function takeReport(
  queue: PendingActivityEvent[],
  now: number,
  max: number = ACTIVITY_REPORT_MAX,
): { report: ActivityReportEvent[]; sent: PendingActivityEvent[]; rest: PendingActivityEvent[] } {
  const sent = queue.slice(0, max);
  const report = sent.map((e) => {
    const out: ActivityReportEvent = { type: e.type, ago: Math.max(0, Math.round(now - e.at)) };
    if (e.chars !== undefined) out.chars = e.chars;
    if (e.seconds !== undefined) out.seconds = e.seconds;
    if (e.status !== undefined) out.status = e.status;
    return out;
  });
  return { report, sent, rest: queue.slice(sent.length) };
}

// ---------------------------------------------------------------------------
// The teacher's view
// ---------------------------------------------------------------------------

export const ACTIVITY_EVENT_LABEL: Record<ActivityEventType, string> = {
  COPY: 'エディタ内でコピー',
  CUT: 'エディタ内で切り取り',
  PAGE_COPY: '問題文などをコピー',
  PASTE_INTERNAL: 'ページ内でコピーした文字を貼り付け',
  PASTE_EXTERNAL: '外部からの貼り付け',
  LEAVE: '画面を離れた',
  RUN: '実行',
};

/** Events a teacher should look at first. */
export function isNotableEvent(type: ActivityEventType): boolean {
  return type === 'PASTE_EXTERNAL' || type === 'LEAVE' || type === 'PAGE_COPY';
}

/** "1分05秒" style duration. */
export function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds}秒`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m < 60) return `${m}分${String(s).padStart(2, '0')}秒`;
  return `${Math.floor(m / 60)}時間${String(m % 60).padStart(2, '0')}分`;
}

export interface ActivityCounts {
  copyCount: number;
  cutCount: number;
  pageCopyCount: number;
  internalPasteCount: number;
  externalPasteCount: number;
  externalPastedChars: number;
  leaveCount: number;
  leaveSeconds: number;
  runCount: number;
  failedRunCount: number;
  pasteAfterLeaveCount: number;
}

/**
 * The teacher's one-line summary, notable items first, zeros left out (pure).
 * `notable` marks the ones worth a look: pastes from outside, copies of the
 * statement, leaving the page.
 */
export function activitySummaryParts(a: ActivityCounts): { text: string; notable: boolean }[] {
  const parts: { text: string; notable: boolean }[] = [];
  if (a.externalPasteCount > 0) {
    parts.push({ text: `外部からの貼り付け ${a.externalPasteCount}回（${a.externalPastedChars}字）`, notable: true });
  }
  if (a.pasteAfterLeaveCount > 0) {
    parts.push({ text: `うち画面に戻った直後 ${a.pasteAfterLeaveCount}回`, notable: true });
  }
  if (a.leaveCount > 0) {
    parts.push({ text: `画面を離れた ${a.leaveCount}回（計${formatSeconds(a.leaveSeconds)}）`, notable: true });
  }
  if (a.pageCopyCount > 0) parts.push({ text: `問題文などのコピー ${a.pageCopyCount}回`, notable: true });
  if (a.copyCount + a.cutCount > 0) {
    parts.push({ text: `エディタ内のコピー・切り取り ${a.copyCount + a.cutCount}回`, notable: false });
  }
  if (a.internalPasteCount > 0) {
    parts.push({ text: `ページ内でコピーした文字の貼り付け ${a.internalPasteCount}回`, notable: false });
  }
  if (a.runCount > 0) {
    parts.push({ text: `実行 ${a.runCount}回（うち正解以外 ${a.failedRunCount}回）`, notable: false });
  }
  return parts;
}

/** A sort value for the results table: how much is worth a look. */
export function activityAttention(a: ActivityCounts | null): number | null {
  if (!a) return null;
  return a.externalPasteCount + a.leaveCount + a.pageCopyCount;
}
