import { useCallback, useEffect } from 'react';
import { apiRequest } from '../api/client';
import {
  classifyPaste,
  enqueue,
  LeaveTracker,
  RecentCopies,
  takeReport,
  type PendingActivityEvent,
} from '../lib/activityTracker';
import type { SubmissionOverallStatus } from '../types/exam';
import { useLatestRef } from './useLatestRef';

// 操作の記録 (lib/activityTracker.ts) for a student task page: listens for
// copies, cuts, pastes and leaving the page while `endpoint` is set (the
// task's POST …/activity route) and reports them every few seconds, when the
// task changes and when the page goes away. The editor's own copies come
// through the returned `onEditorCopy` (CodeEditor's onCopyText), since only
// the editor knows its selection; any other copy in the page is PAGE_COPY.
// The page reports each finished 実行 through `onRun`.

const FLUSH_INTERVAL_MS = 10_000;

// Shared by every task page of the tab: a paste on task 2 of text copied on
// task 1 is still a paste from this page.
const recentCopies = new RecentCopies();

/** Remember text the app itself put on the clipboard (a copy button). */
export function rememberAppCopy(text: string): void {
  recentCopies.remember(text);
}

// Queued events per endpoint, kept at module level so a task left by the
// SPA's navigation still gets its last events sent.
const queues = new Map<string, PendingActivityEvent[]>();
const sending = new Set<string>();

/** On logout: the next person's session must not send them. */
export function clearActivityQueues(): void {
  queues.clear();
}

function push(endpoint: string, event: PendingActivityEvent): void {
  queues.set(endpoint, enqueue(queues.get(endpoint) ?? [], event));
}

async function flush(endpoint: string, keepalive = false): Promise<void> {
  if (sending.has(endpoint) && !keepalive) return;
  const queue = queues.get(endpoint) ?? [];
  if (queue.length === 0) return;
  const { report, sent, rest } = takeReport(queue, Date.now());
  queues.set(endpoint, rest);
  sending.add(endpoint);
  try {
    const res = await apiRequest(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: report }),
      keepalive,
    });
    // 401: logged out meanwhile; the same student logs in again over the page.
    if (res.status === 401) throw new Error('401');
    // Other 4xx: the attempt is over or the task is gone — nothing to retry.
    if (res.status >= 500) throw new Error(String(res.status));
  } catch {
    // Network or server failure: put them back in front for the next try.
    queues.set(endpoint, [...sent, ...(queues.get(endpoint) ?? [])]);
    return;
  } finally {
    sending.delete(endpoint);
  }
  if ((queues.get(endpoint) ?? []).length > 0 && !keepalive) await flush(endpoint);
}

/** Sends what is still queued (best effort). */
export async function flushActivity(): Promise<void> {
  await Promise.all([...queues.keys()].map((endpoint) => flush(endpoint)));
}

function flushAll(keepalive: boolean): void {
  for (const endpoint of queues.keys()) void flush(endpoint, keepalive);
}

function insideEditor(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.monaco-editor, .plain-editor') !== null;
}

function selectedPageText(target: EventTarget | null): string {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const { selectionStart, selectionEnd, value } = target;
    if (selectionStart !== null && selectionEnd !== null) return value.slice(selectionStart, selectionEnd);
  }
  return document.getSelection()?.toString() ?? '';
}

export function useActivityLog(endpoint: string | null) {
  const endpointRef = useLatestRef(endpoint);

  useEffect(() => {
    if (!endpoint) return;
    const leave = new LeaveTracker();
    const add = (event: PendingActivityEvent) => push(endpoint, event);

    const onCopyOrCut = (e: ClipboardEvent) => {
      if (insideEditor(e.target)) return; // the editor reports its own
      const text = selectedPageText(e.target);
      if (!text) return;
      recentCopies.remember(text);
      add({ type: 'PAGE_COPY', at: Date.now(), chars: text.length });
    };
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!text) return;
      add({ type: classifyPaste(text, recentCopies), at: Date.now(), chars: text.length });
    };
    // Text dropped into the editor comes in without a paste.
    let draggedFromPage = false;
    const onDragStart = () => {
      draggedFromPage = true;
    };
    const onDragEnd = () => {
      draggedFromPage = false;
    };
    const onDrop = (e: DragEvent) => {
      const text = e.dataTransfer?.getData('text/plain') ?? '';
      if (!text || !insideEditor(e.target)) return;
      const type = draggedFromPage ? 'PASTE_INTERNAL' : classifyPaste(text, recentCopies);
      add({ type, at: Date.now(), chars: text.length });
    };
    const onLeave = () => leave.leave(Date.now());
    const onBack = () => {
      const event = leave.back(Date.now());
      if (event) {
        add(event);
        void flush(endpoint);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onLeave();
      else if (document.hasFocus()) onBack();
    };
    const onPageHide = () => flushAll(true);

    // Capture phase: the editor handles these events itself and may stop them.
    window.addEventListener('copy', onCopyOrCut, true);
    window.addEventListener('cut', onCopyOrCut, true);
    window.addEventListener('paste', onPaste, true);
    window.addEventListener('dragstart', onDragStart, true);
    window.addEventListener('dragend', onDragEnd, true);
    window.addEventListener('drop', onDrop, true);
    window.addEventListener('blur', onLeave);
    window.addEventListener('focus', onBack);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    const timer = window.setInterval(() => void flush(endpoint), FLUSH_INTERVAL_MS);
    if (document.visibilityState === 'hidden' || !document.hasFocus()) onLeave();

    return () => {
      window.removeEventListener('copy', onCopyOrCut, true);
      window.removeEventListener('cut', onCopyOrCut, true);
      window.removeEventListener('paste', onPaste, true);
      window.removeEventListener('dragstart', onDragStart, true);
      window.removeEventListener('dragend', onDragEnd, true);
      window.removeEventListener('drop', onDrop, true);
      window.removeEventListener('blur', onLeave);
      window.removeEventListener('focus', onBack);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.clearInterval(timer);
      // An absence still open when the task is left (rare: the page is
      // normally left from inside it) ends now.
      const event = leave.back(Date.now());
      if (event) push(endpoint, event);
      void flush(endpoint);
    };
  }, [endpoint]);

  /** CodeEditor's onCopyText: a copy or cut inside the editor. */
  const onEditorCopy = useCallback((kind: 'copy' | 'cut', text: string) => {
    const current = endpointRef.current;
    if (!text) return;
    recentCopies.remember(text);
    if (current) push(current, { type: kind === 'copy' ? 'COPY' : 'CUT', at: Date.now(), chars: text.length });
  }, [endpointRef]);

  /** A 実行 that ended in a verdict (a stopped or failed one doesn't count). */
  const onRun = useCallback((status: SubmissionOverallStatus) => {
    const current = endpointRef.current;
    if (current) push(current, { type: 'RUN', at: Date.now(), status });
  }, [endpointRef]);

  return { onEditorCopy, onRun };
}
