import { apiDownload, apiFetch, LONG_TIMEOUT_MS } from './client';
import type { ComparisonMode, DeletionImpact, Language, Solution, TaskDetail, TestCase } from '../types/exam';


interface TaskInput {
  order?: number;
  title: string;
  statementMarkdown?: string;
  language?: Language;
  starterCode?: string | null;
  points?: number;
  comparisonMode?: ComparisonMode;
  floatTolerance?: number;
  allowPartialCredit?: boolean;
  tags?: string[];
  isPublic?: boolean;
  aiHintEnabled?: boolean;
  aiHintMaxStage?: number;
  // 学習のねらい (an objective of the task's exam); null clears.
  objectiveId?: string | null;
}

interface TestCaseInput {
  input: string;
  expectedOutput: string;
  isSample?: boolean;
  order?: number;
  timeLimitMs?: number;
  memoryLimitMb?: number;
}

export function createTask(examId: string, input: TaskInput) {
  return apiFetch<{ task: TaskDetail }>(`/api/exams/${examId}/tasks`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function getTask(taskId: string) {
  return apiFetch<{ task: TaskDetail }>(`/api/tasks/${taskId}`);
}

export function updateTask(taskId: string, input: Partial<TaskInput>) {
  return apiFetch<{ task: TaskDetail }>(`/api/tasks/${taskId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteTask(taskId: string) {
  return apiFetch<void>(`/api/tasks/${taskId}`, { method: 'DELETE' });
}

export function getTaskDeletionImpact(taskId: string) {
  return apiFetch<DeletionImpact>(`/api/tasks/${taskId}/deletion-impact`);
}

export function createTestCase(taskId: string, input: TestCaseInput) {
  return apiFetch<{ testCase: TestCase }>(`/api/tasks/${taskId}/test-cases`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function bulkCreateTestCases(
  taskId: string,
  cases: { input: string; expectedOutput: string; isSample: boolean }[],
) {
  return apiFetch<{ testCases: TestCase[] }>(`/api/tasks/${taskId}/test-cases/bulk`, {
    method: 'POST',
    body: JSON.stringify({ cases }),
  });
}

// Copies the task (with test cases + solutions) into the same exam, or into
// `examId` when given. Returns the new task.
export function duplicateTask(taskId: string, examId?: string) {
  return apiFetch<{ task: TaskDetail }>(`/api/tasks/${taskId}/duplicate`, {
    method: 'POST', timeoutMs: LONG_TIMEOUT_MS,
    body: JSON.stringify(examId ? { examId } : {}),
  });
}

// Re-run every existing submission for this task through the judge (Java only).
export function regradeTask(taskId: string) {
  return apiFetch<{ regraded: number; changed: number; failed: number }>(
    `/api/tasks/${taskId}/regrade`,
    { method: 'POST', timeoutMs: LONG_TIMEOUT_MS },
  );
}

export function updateTestCase(testCaseId: string, input: Partial<TestCaseInput>) {
  return apiFetch<{ testCase: TestCase }>(`/api/test-cases/${testCaseId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteTestCase(testCaseId: string) {
  return apiFetch<void>(`/api/test-cases/${testCaseId}`, { method: 'DELETE' });
}

export function upsertSolution(taskId: string, language: Language, code: string) {
  return apiFetch<{ solution: Solution }>(`/api/tasks/${taskId}/solutions/${language}`, {
    method: 'PUT',
    body: JSON.stringify({ code }),
  });
}

// Server-side dry run of a candidate solution against a task's test cases
// (Java only — C/JS/TS/Python are run in the browser). Returns the same shape
// `runClientSide` does so both paths feed one comparison UI.
export interface SolutionCheckResponse {
  compileFailed: boolean;
  compileStderr: string;
  outcomes: {
    testCaseId: string;
    stage: 'success' | 'runtime_error';
    stdout: string;
    // Failed runs only, capped (AI作問サポート's auto-repair reads it).
    stderr?: string;
    timeMs?: number;
  }[];
}

// Java only (server-side judge). With `inputs`, runs against those ad-hoc
// stdin values instead of the saved test cases (outcome testCaseId = index).
export function checkSolution(taskId: string, code: string, inputs?: string[]) {
  return apiFetch<SolutionCheckResponse>(`/api/tasks/${taskId}/check-solution`, {
    method: 'POST', timeoutMs: LONG_TIMEOUT_MS,
    body: JSON.stringify(inputs ? { code, inputs } : { code }),
  });
}

// Downloads the task (statement, test cases, solutions) as a portable JSON
// file — same content `duplicateTask` copies, but as a file a teacher can
// move between separate server instances or hand to a colleague, which the
// shared task bank (below) can't do on its own.
export function exportTask(taskId: string): Promise<void> {
  return apiDownload(`/api/tasks/${taskId}/export`, `task-${taskId}.json`, '問題のエクスポートに失敗しました。');
}

// Counterpart to `exportTask` — imports a previously exported file (or one
// containing multiple tasks) into `examId`, appended last.
export function importTasksIntoExam(examId: string, payload: unknown) {
  return apiFetch<{ tasks: TaskDetail[] }>(`/api/exams/${examId}/tasks/import`, {
    method: 'POST', timeoutMs: LONG_TIMEOUT_MS,
    body: JSON.stringify(payload),
  });
}
