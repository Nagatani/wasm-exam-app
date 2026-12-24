import { ApiError, apiFetch } from './client';
import type { CodeExport } from '../lib/codeExport';
import type { ExamNotice } from '../types/exam';
import type {
  JudgeOutcome,
  JudgeVerdict,
  StudentAttempt,
  StudentExamResult,
  StudentExamState,
  StudentExamSummary,
  StudentResultTask,
  StudentTaskResponse,
  AttemptReview,
  TaskDraftMetrics,
} from '../types/student';

// The answer language is fixed by the task, so run bodies carry no language
// field — only the per-mode payload differs.
//
// Client-executed languages (C/JS/TS/Python): the browser ran the program and
// reports what it printed per test case.
interface ClientExecInput {
  compileFailed: boolean;
  outcomes: JudgeOutcome[];
}

// Server-executed languages (Java): the browser sends the source; the judge
// container compiles + runs it.
interface ServerExecInput {
  code: string;
}

type RunInput = ClientExecInput | ServerExecInput;

export function listStudentExams() {
  return apiFetch<{ exams: StudentExamSummary[]; serverNow: string }>('/api/student/exams');
}

export function getStudentExam(examId: string) {
  return apiFetch<StudentExamState>(`/api/student/exams/${examId}`);
}

// What a teacher changed while the exam is being taken (hooks/useExamLive.ts).
export interface ExamLive {
  deadline: string;
  serverNow: string;
  notices: ExamNotice[];
  statementVersions: Record<string, string>;
}

export function getExamLive(examId: string) {
  return apiFetch<ExamLive>(`/api/student/exams/${examId}/live`);
}

// Begin a new attempt, or resume the in-progress one. Explicit — visiting the
// exam never burns an attempt.
export function startAttempt(examId: string, startCode?: string) {
  return apiFetch<{ attempt: StudentAttempt }>(`/api/student/exams/${examId}/attempts`, {
    method: 'POST',
    body: JSON.stringify({ startCode }),
  });
}

export function getStudentTask(taskId: string) {
  return apiFetch<StudentTaskResponse>(`/api/student/tasks/${taskId}`);
}

export function runTask(taskId: string, input: RunInput) {
  return apiFetch<{ verdict: JudgeVerdict; compileStderr?: string; runtimeStderr?: Record<string, string> }>(
    `/api/student/tasks/${taskId}/run`,
    { method: 'POST', body: JSON.stringify(input) },
  );
}

// Per-task "下書き保存". Overwrites the current attempt's draft for this task;
// never judged. A short timeout: saves run one at a time, so one that never
// answers would hold up every later save and the time-up hand-off.
export const DRAFT_SAVE_TIMEOUT_MS = 10_000;
// `deadline` / `taskVersion` tell the page about a time extension or a
// corrected statement.
export interface DraftSaveReply {
  ok: true;
  updatedAt: string;
  deadline: string;
  serverNow: string;
  taskVersion: string;
}

// Another tab or computer saved this draft since `expectedCode`.
export interface DraftConflict {
  draft: TaskDraftMetrics & { code: string; updatedAt: string };
}

export function draftConflict(err: unknown): DraftConflict['draft'] | null {
  return err instanceof ApiError && err.status === 409
    ? ((err.body as Partial<DraftConflict> | undefined)?.draft ?? null)
    : null;
}

// `expectedCode`: the draft as this page last knew it (null = none yet). When
// the server holds another one, nothing is saved (draftConflict()).
export function saveTaskDraft(
  taskId: string,
  code: string,
  metrics: TaskDraftMetrics,
  expectedCode: string | null,
) {
  return apiFetch<DraftSaveReply>(`/api/student/tasks/${taskId}/draft`, {
    method: 'PUT',
    timeoutMs: DRAFT_SAVE_TIMEOUT_MS,
    body: JSON.stringify({ code, ...metrics, expectedCode }),
  });
}

// Everything the review page needs to grade the in-progress attempt.
export function getSubmitPayload(examId: string) {
  return apiFetch<AttemptReview>(`/api/student/exams/${examId}/attempt`);
}

// Finalize the current attempt: the server locks it (202, status GRADING)
// and the judge grades the saved drafts; the result arrives later via
// getStudentExamResult.
export function submitExam(examId: string) {
  return apiFetch<{
    attempt: { attemptNumber: number; score: null; submittedAt: string; status: 'GRADING' };
  }>(`/api/student/exams/${examId}/submit`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function getStudentExamResult(examId: string) {
  return apiFetch<StudentExamResult>(`/api/student/exams/${examId}/result`);
}

// 未保存コードの申告: `savedAt` is this device's clock (epoch ms).
export function sendCodeClaim(
  examId: string,
  claim: { attemptId: string; taskId: string; code: string; note: string; savedAt: number },
) {
  return apiFetch<{ ok: true }>(`/api/student/exams/${examId}/code-claims`, {
    method: 'POST',
    body: JSON.stringify({ ...claim, savedAt: new Date(claim.savedAt).toISOString() }),
  });
}

export function getStudentResultTask(examId: string, taskId: string) {
  return apiFetch<StudentResultTask>(`/api/student/exams/${examId}/result/tasks/${taskId}`);
}

/** Rejects with a 403 while 自由に試す is closed for an exam. */
export function checkPlayground() {
  return apiFetch<{ ok: true }>('/api/student/playground');
}

export function getMyCode(courseId: string | null) {
  return apiFetch<CodeExport>(`/api/student/my-code${courseId ? `?courseId=${encodeURIComponent(courseId)}` : ''}`);
}
