import { apiFetch, ApiError } from './client';
import type {
  ComparisonMode,
  ExamDetail,
  ExamMode,
  ExamResults,
  ExamStatus,
  ExamSummary,
  ExamTeacher,
  Language,
  SubmissionDetail,
  PracticeStats,
  PracticeHistory,
  TeacherDashboardSummary,
} from '../types/exam';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;

interface ExamInput {
  title: string;
  description?: string | null;
  // Required unless mode is PRACTICE (untimed).
  timeLimitMinutes?: number | null;
  // EXAM (default) or PRACTICE. Omit to keep the current value (default EXAM
  // on create).
  mode?: ExamMode;
  // null = unlimited retakes; omit to keep the current value (default 1).
  maxAttempts?: number | null;
  // ISO datetime strings or null (clear). Omit to keep.
  opensAt?: string | null;
  closesAt?: string | null;
  // Course id or null (unscope). Omit to keep.
  courseId?: string | null;
  // Default language for new tasks in this exam. Omit to keep (default C on
  // create).
  defaultLanguage?: Language;
  status?: ExamStatus;
}

export function getTeacherDashboard() {
  return apiFetch<TeacherDashboardSummary>('/api/exams/dashboard');
}

export function listExams() {
  return apiFetch<{ exams: ExamSummary[] }>('/api/exams');
}

export function getExam(examId: string) {
  return apiFetch<{ exam: ExamDetail }>(`/api/exams/${examId}`);
}

export function createExam(input: ExamInput) {
  return apiFetch<{ exam: ExamDetail }>('/api/exams', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

// 作問サポート: create a ready-made sample exam / practice set (DRAFT) whose
// tasks, test cases and reference solutions are all in `language`.
export function createSampleExam(mode: ExamMode, language: Language) {
  return apiFetch<{ exam: ExamSummary }>('/api/exams/samples', {
    method: 'POST',
    body: JSON.stringify({ mode, language }),
  });
}

export function updateExam(examId: string, input: Partial<ExamInput>) {
  return apiFetch<{ exam: ExamDetail }>(`/api/exams/${examId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteExam(examId: string) {
  return apiFetch<void>(`/api/exams/${examId}`, { method: 'DELETE' });
}

// `asPractice`: copy a timed exam as an untimed practice set (演習として複製).
export function duplicateExam(examId: string, options: { asPractice?: boolean } = {}) {
  return apiFetch<{ exam: ExamSummary }>(`/api/exams/${examId}/duplicate`, {
    method: 'POST',
    ...(options.asPractice ? { body: JSON.stringify({ as: 'PRACTICE' }) } : {}),
  });
}

export async function exportExam(examId: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/exams/${examId}/export`, { credentials: 'include' });
  } catch {
    throw new ApiError(
      'サーバーに接続できませんでした。ネットワーク環境を確認し、しばらくしてから再度お試しください。',
      0,
    );
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.error ?? '試験のエクスポートに失敗しました。', res.status);
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/);
  const asciiMatch = disposition.match(/filename="([^"]+)"/);
  const filename = utf8Match
    ? decodeURIComponent(utf8Match[1])
    : (asciiMatch?.[1] ?? `exam-${examId}.json`);

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function importExam(payload: unknown) {
  return apiFetch<{ exam: ExamSummary; hasUploadReferences: boolean }>('/api/exams/import', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function getExamResults(examId: string) {
  return apiFetch<ExamResults>(`/api/exams/${examId}/results`);
}

export interface PublishIssue {
  level: 'error' | 'warn';
  message: string;
  taskId?: string;
}

// Advisory pre-publish sanity check for a teacher.
export function getPublishCheck(examId: string) {
  return apiFetch<{ issues: PublishIssue[] }>(`/api/exams/${examId}/publish-check`);
}

export interface VerificationBundleTestCase {
  id: string;
  order: number;
  input: string;
  expectedOutput: string;
  isSample: boolean;
  timeLimitMs: number;
  memoryLimitMb: number;
}

export interface VerificationBundleTask {
  id: string;
  order: number;
  title: string;
  language: Language;
  comparisonMode: ComparisonMode;
  floatTolerance: number;
  testCases: VerificationBundleTestCase[];
  solutionCode: string | null;
}

// Teacher-only bundle of all tasks' test cases and matching reference solutions
// for exam-wide batch verification.
export function getVerificationBundle(examId: string) {
  return apiFetch<{ tasks: VerificationBundleTask[] }>(`/api/exams/${examId}/verification-bundle`);
}

// Per-student time accommodation (minutes; 0 removes it).
// "もう1回受けさせる": extra attempts for one student (0 removes).
export function setExtraAttempts(examId: string, studentId: string, extraAttempts: number) {
  return apiFetch<{ extraAttempts: number }>(
    `/api/exams/${examId}/students/${studentId}/extra-attempts`,
    { method: 'PUT', body: JSON.stringify({ extraAttempts }) },
  );
}

export function setTimeExtension(examId: string, studentId: string, extraMinutes: number) {
  return apiFetch<{ extraMinutes: number }>(
    `/api/exams/${examId}/students/${studentId}/time-extension`,
    { method: 'PUT', body: JSON.stringify({ extraMinutes }) },
  );
}

// A student's submitted code + per-test-case outcomes for one submitted
// attempt (teacher review) — the latest unless `attemptNumber` is given.
export function getSubmissionDetail(examId: string, studentId: string, attemptNumber?: number) {
  const query = attemptNumber === undefined ? '' : `?attempt=${attemptNumber}`;
  return apiFetch<SubmissionDetail>(
    `/api/exams/${examId}/students/${studentId}/submission-detail${query}`,
  );
}

// Deletes every submission + the exam-attempt record for one student on this
// exam — irreversible. Used to "差し戻し" (revert) a student back to
// never-having-taken the exam.
export function deleteStudentExamResults(examId: string, studentId: string) {
  return apiFetch<void>(`/api/exams/${examId}/students/${studentId}/results`, {
    method: 'DELETE',
  });
}

// The results endpoint returns JSON but the CSV export is a separate route
// returning text/csv, so it can't go through apiFetch's JSON parsing — this
// fetches the blob directly and triggers a browser download.
export async function downloadExamResultsCsv(examId: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/api/exams/${examId}/results/csv`, {
      credentials: 'include',
    });
  } catch {
    // Same reasoning as apiFetch's own network-failure handling (this fetch
    // bypasses apiFetch, being a blob download, so it needs its own copy).
    throw new ApiError(
      'サーバーに接続できませんでした。ネットワーク環境を確認し、しばらくしてから再度お試しください。',
      0,
    );
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.error ?? 'CSVのダウンロードに失敗しました。', res.status);
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const asciiMatch = disposition.match(/filename="([^"]+)"/);
  const filename = asciiMatch?.[1] ?? `exam-results-${examId}.csv`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// 演習の状況 (PRACTICE-mode exams only).
export function getPracticeStats(examId: string) {
  return apiFetch<PracticeStats>(`/api/exams/${examId}/practice-stats`);
}

export function getPracticeHistory(examId: string, studentId: string, taskId: string) {
  return apiFetch<PracticeHistory>(
    `/api/exams/${examId}/practice-stats/students/${studentId}/tasks/${taskId}`,
  );
}

// Co-editors of an exam (server/src/lib/examAccess.ts): the creator or an
// administrator adds a teacher by 学籍番号, or removes one.
export function addExamEditor(examId: string, studentNumber: string) {
  return apiFetch<{ editor: ExamTeacher }>(`/api/exams/${examId}/editors`, {
    method: 'POST',
    body: JSON.stringify({ studentNumber }),
  });
}

export function removeExamEditor(examId: string, userId: string) {
  return apiFetch<void>(`/api/exams/${examId}/editors/${userId}`, { method: 'DELETE' });
}
