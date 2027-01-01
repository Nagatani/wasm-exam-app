import { LANGUAGE_TEMPLATE } from '../lib/language';
import type { ProducedFile, TaskFile } from '../../shared/taskFiles.js';
import { apiDownload, apiFetch, LONG_TIMEOUT_MS } from './client';
import type { ComparisonMode, DeletionImpact, Language, Solution, TaskDetail, TestCase, TaskUsage, WrongAnswer } from '../types/exam';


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
  explanationMarkdown?: string;
  solutionAfterSolved?: boolean;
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
  files?: TaskFile[];
  expectedFiles?: TaskFile[];
}

// `expected` (lib/changedFields.ts): what the changed fields held when the
// form was loaded; 409 when someone changed one of them since.
type Expected<T> = { expected?: Partial<T> };

export function createTask(examId: string, input: TaskInput) {
  return apiFetch<{ task: TaskDetail }>(`/api/exams/${examId}/tasks`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/**
 * 「+ 問題を追加」: after the last task, with the skeleton of its language and
 * the settings of the task before it (`previous`).
 */
export function createNextTask(
  examId: string,
  number: number,
  language: Language,
  previous?: Pick<TaskDetail, 'points' | 'allowPartialCredit' | 'aiHintEnabled' | 'aiHintMaxStage'>,
) {
  return createTask(examId, {
    title: `問題${number}`,
    language,
    starterCode: LANGUAGE_TEMPLATE[language],
    points: previous?.points || 10,
    ...(previous && {
      allowPartialCredit: previous.allowPartialCredit,
      aiHintEnabled: previous.aiHintEnabled,
      aiHintMaxStage: previous.aiHintMaxStage,
    }),
  });
}

export function saveWrongAnswers(taskId: string, wrongAnswers: WrongAnswer[], expected: WrongAnswer[]) {
  const fields = (list: WrongAnswer[]) => list.map(({ note, code }) => ({ note, code }));
  return apiFetch<{ wrongAnswers: WrongAnswer[] }>(`/api/tasks/${taskId}/wrong-answers`, {
    method: 'PUT',
    body: JSON.stringify({ wrongAnswers: fields(wrongAnswers), expected: fields(expected) }),
  });
}

export function getTask(taskId: string) {
  return apiFetch<{ task: TaskDetail }>(`/api/tasks/${taskId}`);
}

export function updateTask(taskId: string, input: Partial<TaskInput> & Expected<TaskInput>) {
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
  cases: Pick<TestCaseInput, 'input' | 'expectedOutput' | 'isSample' | 'timeLimitMs' | 'memoryLimitMb'>[],
  // In place of the existing ones instead of after them.
  replace = false,
) {
  return apiFetch<{ testCases: TestCase[] }>(`/api/tasks/${taskId}/test-cases/bulk`, {
    method: 'POST',
    body: JSON.stringify({ cases, replace }),
  });
}

export function bulkDeleteTestCases(taskId: string, ids: string[]) {
  return apiFetch<{ testCases: TestCase[] }>(`/api/tasks/${taskId}/test-cases/bulk-delete`, {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
}

export function bulkSetSample(taskId: string, ids: string[], isSample: boolean) {
  return apiFetch<{ testCases: TestCase[] }>(`/api/tasks/${taskId}/test-cases/bulk-sample`, {
    method: 'POST',
    body: JSON.stringify({ ids, isSample }),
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

// Whether students are on this task or have submitted it (TaskUsageNotice).
export function getTaskUsage(taskId: string) {
  return apiFetch<TaskUsage>(`/api/tasks/${taskId}/usage`);
}

export function updateTestCase(testCaseId: string, input: Partial<TestCaseInput> & Expected<TestCaseInput>) {
  return apiFetch<{ testCase: TestCase }>(`/api/test-cases/${testCaseId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteTestCase(testCaseId: string) {
  return apiFetch<void>(`/api/test-cases/${testCaseId}`, { method: 'DELETE' });
}

// `expectedCode`: the saved solution when the editor was opened ('' = none).
export function upsertSolution(taskId: string, language: Language, code: string, expectedCode: string) {
  return apiFetch<{ solution: Solution }>(`/api/tasks/${taskId}/solutions/${language}`, {
    method: 'PUT',
    body: JSON.stringify({ code, expectedCode }),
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
    stage: 'success' | 'runtime_error' | 'tle' | 'mle';
    stdout: string;
    // Failed runs only, capped.
    stderr?: string;
    timeMs?: number;
    files?: ProducedFile[];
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

export interface SolutionCheckReport {
  code: string;
  comparisonMode: ComparisonMode;
  floatTolerance: number;
  cases: (Pick<TestCase, 'id' | 'input' | 'expectedOutput' | 'files' | 'expectedFiles'> & { passed: boolean })[];
}

// Tells the server what a 検証 of the reference solution found, for the
// publish check (ignored there unless it is about what is saved). Best effort:
// the teacher already sees the result, and a viewer isn't allowed to record it.
export function reportSolutionCheck(taskId: string, report: SolutionCheckReport): Promise<void> {
  return apiFetch(`/api/tasks/${taskId}/solution-check-result`, {
    method: 'POST',
    body: JSON.stringify(report),
  }).then(
    () => {},
    () => {},
  );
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
  return apiFetch<{ tasks: TaskDetail[]; missingImages: number }>(`/api/exams/${examId}/tasks/import`, {
    method: 'POST', timeoutMs: LONG_TIMEOUT_MS,
    body: JSON.stringify(payload),
  });
}
