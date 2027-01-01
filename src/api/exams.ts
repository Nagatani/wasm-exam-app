import type { TaskFile } from '../../shared/taskFiles.js';
import type {
  TaskFailures, DeletionImpact } from '../types/exam';
import type { ExportPart, ImportPart } from '../../shared/exportParts.js';
import type { SubmittedCode } from '../lib/similarCode';
import { apiDownload, apiFetch, LONG_TIMEOUT_MS } from './client';
import type {
  CodeClaim,
  ComparisonMode,
  ExamDetail,
  ExamMode,
  ExamObjective,
  ExamResults,
  ExamSettings,
  ExamStatus,
  ExamSummary,
  ExamTeacher,
  Language,
  SubmissionDetail,
  PracticeStats,
  PracticeSubmissionResults,
  RegradeJob,
  PracticeHistory,
  TeacherDashboardSummary,
  WrongAnswer,
} from '../types/exam';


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
  // EXAM only: release the submissions' detail / the model solutions.
  resultsReleased?: boolean;
  solutionsReleased?: boolean;
  isTrial?: boolean;
  editorCompletion?: boolean;
  practiceDuringExam?: boolean;
  shuffleTasks?: boolean;
  startCode?: string | null;
  // PRACTICE only: 目安の期限.
  dueAt?: string | null;
  // EXAM only.
  scoresHeld?: boolean;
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

// FILES: reading and writing files (FILE_LANGUAGES only).
export type SampleContent = 'BASIC' | 'FILES';

// 作問サポート: create a ready-made sample exam / practice set (DRAFT) whose
// tasks, test cases and reference solutions are all in `language`.
export function createSampleExam(mode: ExamMode, language: Language, content: SampleContent) {
  return apiFetch<{ exam: ExamSummary }>('/api/exams/samples', {
    method: 'POST', timeoutMs: LONG_TIMEOUT_MS,
    body: JSON.stringify({ mode, language, content }),
  });
}

// `expected` (lib/changedFields.ts): what the changed fields held when the
// form was loaded; 409 when someone changed one of them since.
type Expected<T> = { expected?: Partial<T> };

export function updateExam(examId: string, input: Partial<ExamInput> & Expected<ExamInput>) {
  return apiFetch<{ exam: ExamDetail }>(`/api/exams/${examId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function getExamDeletionImpact(examId: string) {
  return apiFetch<DeletionImpact>(`/api/exams/${examId}/deletion-impact`);
}

export function deleteExam(examId: string) {
  return apiFetch<void>(`/api/exams/${examId}`, { method: 'DELETE' });
}

// `asPractice`: copy a timed exam as an untimed practice set (演習として複製).
export function duplicateExam(examId: string, options: { asPractice?: boolean } = {}) {
  return apiFetch<{ exam: ExamSummary }>(`/api/exams/${examId}/duplicate`, {
    method: 'POST', timeoutMs: LONG_TIMEOUT_MS,
    ...(options.asPractice ? { body: JSON.stringify({ as: 'PRACTICE' }) } : {}),
  });
}

/** The chosen exams and practice sets in one file, which importExams() takes. */
export function exportExams(examIds: string[], parts: ExportPart[]): Promise<void> {
  return apiDownload('/api/exams/export', 'exams.json', 'エクスポートに失敗しました。', { examIds, parts });
}

// What an exported file holds of one exam (server/src/lib/examBundle.ts).
export interface FileExam {
  settings: Omit<ExamSettings, 'courseId'>;
  // The class it was in, by name.
  course: { name: string; term: string | null } | null;
  // What there is to take besides the basics.
  parts: ImportPart[];
  objectiveCount: number;
  totalPoints: number;
  tasks: { title: string; language: Language; points: number; testCaseCount: number; isPublic: boolean }[];
}

/** Reads a file without storing anything; the images needn't travel for it. */
export function checkImportFile(file: unknown) {
  const body = file !== null && typeof file === 'object' && !Array.isArray(file) ? { ...file, images: undefined } : file;
  return apiFetch<{ exams: FileExam[] }>('/api/exams/import/check', {
    method: 'POST', timeoutMs: LONG_TIMEOUT_MS,
    body: JSON.stringify(body),
  });
}

/** All or nothing. `index`: the exam's place in the file. */
export function importExams(
  file: unknown,
  exams: { index: number; settings: ExamSettings }[],
  { parts, publicTasks }: { parts: ImportPart[]; publicTasks: boolean },
) {
  return apiFetch<{ exams: ExamSummary[]; missingImages: number }>('/api/exams/import', {
    method: 'POST', timeoutMs: LONG_TIMEOUT_MS,
    body: JSON.stringify({ file, exams, parts, publicTasks }),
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
  files: TaskFile[];
  expectedFiles: TaskFile[];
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
  points: number;
  allowPartialCredit: boolean;
  starterCode: string | null;
  wrongAnswers: WrongAnswer[];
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

// この生徒の受付終了 (ISO; null removes it).
export function setLateAccess(examId: string, studentId: string, closesAt: string | null) {
  return apiFetch<{ closesAt: string | null }>(`/api/exams/${examId}/students/${studentId}/late-access`, {
    method: 'PUT',
    body: JSON.stringify({ closesAt }),
  });
}

// More time for those of these students who are taking the exam now.
export function extendInProgress(examId: string, studentIds: string[], addMinutes: number) {
  return apiFetch<{ extended: number }>(`/api/exams/${examId}/time-extensions`, {
    method: 'POST',
    body: JSON.stringify({ studentIds, addMinutes }),
  });
}

// 受験中の連絡.
export function addExamNotice(examId: string, body: string) {
  return apiFetch<{ ok: true }>(`/api/exams/${examId}/notices`, { method: 'POST', body: JSON.stringify({ body }) });
}

export function deleteExamNotice(examId: string, noticeId: string) {
  return apiFetch<void>(`/api/exams/${examId}/notices/${noticeId}`, { method: 'DELETE' });
}

// A student's submitted code + per-test-case outcomes for one submitted
// attempt (teacher review) — the latest unless `attemptNumber` is given.
// Where the class trips on one task (an exam's or a practice set's).
export function getTaskFailures(examId: string, taskId: string) {
  return apiFetch<TaskFailures>(`/api/exams/${examId}/tasks/${taskId}/failures`);
}

// Every student's newest code for one task (src/lib/similarCode.ts).
export function getSubmittedCodes(examId: string, taskId: string) {
  return apiFetch<{ language: Language; starterCode: string; submissions: SubmittedCode[] }>(
    `/api/exams/${examId}/tasks/${taskId}/submitted-codes`,
  );
}

export function getSubmissionDetail(examId: string, studentId: string, attemptNumber?: number) {
  const query = attemptNumber === undefined ? '' : `?attempt=${attemptNumber}`;
  return apiFetch<SubmissionDetail>(
    `/api/exams/${examId}/students/${studentId}/submission-detail${query}`,
  );
}

// The teacher's comment on one submission (empty removes it).
export function setSubmissionFeedback(examId: string, submissionId: string, comment: string) {
  return apiFetch<{ feedback: string | null }>(`/api/exams/${examId}/submissions/${submissionId}/feedback`, {
    method: 'PUT',
    body: JSON.stringify({ comment }),
  });
}

// The same on one practice submission.
export function setPracticeFeedback(examId: string, submissionId: string, comment: string) {
  return apiFetch<{ feedback: string | null }>(
    `/api/exams/${examId}/practice-stats/submissions/${submissionId}/feedback`,
    { method: 'PUT', body: JSON.stringify({ comment }) },
  );
}

// 講評: the comment on a whole attempt (empty removes it).
export function setAttemptFeedback(examId: string, attemptId: string, comment: string) {
  return apiFetch<{ feedback: string | null }>(`/api/exams/${examId}/attempts/${attemptId}/feedback`, {
    method: 'PUT',
    body: JSON.stringify({ comment }),
  });
}

// 気になる点: marks looked into (shared/attemptSignals.js `signalKeys`) and the note on them.
export function updateSignalReview(
  examId: string,
  studentId: string,
  change: { attemptId: string | null; add?: string[]; remove?: string[]; note?: string },
) {
  return apiFetch<{ ok: true }>(`/api/exams/${examId}/students/${studentId}/signal-review`, {
    method: 'PUT',
    body: JSON.stringify(change),
  });
}

// 未保存コードの申告. Accepting one grades it on the judge first.
export function getCodeClaims(examId: string) {
  return apiFetch<{ claims: CodeClaim[] }>(`/api/exams/${examId}/code-claims`);
}

export function getPendingClaims() {
  return apiFetch<{ exams: { id: string; title: string; count: number }[] }>('/api/exams/code-claims/pending/all');
}

export function decideCodeClaim(examId: string, claimId: string, accept: boolean, reply: string) {
  return apiFetch<void>(`/api/exams/${examId}/code-claims/${claimId}/decision`, {
    method: 'PUT',
    timeoutMs: LONG_TIMEOUT_MS,
    body: JSON.stringify({ accept, reply }),
  });
}

// Regrading runs on the server in the background; the page asks how far it is.
export function startExamRegrade(examId: string, scope: 'all' | 'stale') {
  return apiFetch<{ job: RegradeJob }>(`/api/exams/${examId}/regrade`, {
    method: 'POST',
    body: JSON.stringify({ scope }),
  });
}

export function startTaskRegrade(taskId: string) {
  return apiFetch<{ job: RegradeJob }>(`/api/tasks/${taskId}/regrade`, { method: 'POST' });
}

export function getRegradeJob(examId: string) {
  return apiFetch<{ job: RegradeJob | null }>(`/api/exams/${examId}/regrade`);
}

export interface UsedComment {
  taskId: string;
  comment: string;
  count: number;
}

// The comments already written on this exam, to pick from.
export function getFeedbackComments(examId: string) {
  return apiFetch<{ comments: UsedComment[] }>(`/api/exams/${examId}/feedback-comments`);
}

// Deletes every submission + the exam-attempt record for one student on this
// exam — irreversible. Used to "差し戻し" (revert) a student back to
// never-having-taken the exam.
export function deleteStudentExamResults(examId: string, studentId: string) {
  return apiFetch<void>(`/api/exams/${examId}/students/${studentId}/results`, {
    method: 'DELETE',
  });
}

// The grade table as a CSV file (text/csv, so a download, not apiFetch).
export function downloadExamResultsCsv(examId: string): Promise<void> {
  return apiDownload(`/api/exams/${examId}/results/csv`, `exam-results-${examId}.csv`, 'CSVのダウンロードに失敗しました。');
}

// 演習の状況 (PRACTICE-mode exams only).
export function getPracticeStats(examId: string) {
  return apiFetch<PracticeStats>(`/api/exams/${examId}/practice-stats`);
}

export function downloadPracticeStatsCsv(examId: string): Promise<void> {
  return apiDownload(
    `/api/exams/${examId}/practice-stats/csv`,
    `practice-stats-${examId}.csv`,
    'CSVのダウンロードに失敗しました。',
  );
}

export function getPracticeSubmissionResults(examId: string, submissionId: string) {
  return apiFetch<PracticeSubmissionResults>(`/api/exams/${examId}/practice-stats/submissions/${submissionId}`);
}

export function getPracticeHistory(examId: string, studentId: string, taskId: string) {
  return apiFetch<PracticeHistory>(
    `/api/exams/${examId}/practice-stats/students/${studentId}/tasks/${taskId}`,
  );
}

// Co-editors of an exam (server/src/lib/examAccess.ts): the creator or an
// administrator adds a teacher by 学籍番号, or removes one.
// 学習のねらい: replace the whole list (order = the array's). Listed ids are
// kept (tasks keep pointing at them); an entry without one is new.
export interface ObjectiveInput {
  id?: string;
  unit: string;
  description: string;
}

export function putExamObjectives(examId: string, objectives: ObjectiveInput[]) {
  return apiFetch<{ objectives: ExamObjective[] }>(`/api/exams/${examId}/objectives`, {
    method: 'PUT',
    body: JSON.stringify({ objectives }),
  });
}

// ねらいから問題枠を作る: appends the objectives and their placeholder tasks
// (in the exam's default language).
export interface ScaffoldTaskInput {
  title: string;
  statementMarkdown: string;
  starterCode: string | null;
  points: number;
  comparisonMode: ComparisonMode;
  floatTolerance?: number;
  tags: string[];
}

export interface ScaffoldObjectiveInput {
  unit: string;
  description: string;
  tasks: ScaffoldTaskInput[];
}

export function scaffoldExam(examId: string, objectives: ScaffoldObjectiveInput[]) {
  return apiFetch<{ objectiveCount: number; taskCount: number }>(`/api/exams/${examId}/scaffold`, {
    method: 'POST', timeoutMs: LONG_TIMEOUT_MS,
    body: JSON.stringify({ objectives }),
  });
}

export function addExamEditor(examId: string, studentNumber: string) {
  return apiFetch<{ editor: ExamTeacher }>(`/api/exams/${examId}/editors`, {
    method: 'POST',
    body: JSON.stringify({ studentNumber }),
  });
}

// Another teacher becomes the exam's creator.
export function transferExam(examId: string, studentNumber: string, keepAsEditor: boolean) {
  return apiFetch<{ ok: true }>(`/api/exams/${examId}/creator`, {
    method: 'PUT',
    body: JSON.stringify({ studentNumber, keepAsEditor }),
  });
}

export function removeExamEditor(examId: string, userId: string) {
  return apiFetch<void>(`/api/exams/${examId}/editors/${userId}`, { method: 'DELETE' });
}
