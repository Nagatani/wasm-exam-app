import type { OverallStatus, PerTestCaseResult, PerTestCaseStatus } from '../../shared/judging.js';
import type { ProducedFile, TaskFile } from '../../shared/taskFiles.js';
import type { Language } from './exam';

// Described once for both sides (shared/apiTypes.d.ts).
export type { StudentAttemptRecord, StudentExamSummary } from '../../shared/apiTypes.js';

export interface StudentTaskSummary {
  id: string;
  order: number;
  title: string;
  points: number;
}

export interface StudentAttempt {
  id: string;
  attemptNumber: number;
  startedAt: string;
  // Fixed wall-clock deadline for this attempt (startedAt + time limit).
  deadline: string;
  // Tasks the student has saved a draft for in this attempt.
  draftedTaskIds: string[];
}

export interface StudentExamDetail {
  id: string;
  title: string;
  description: string | null;
  timeLimitMinutes: number;
  tasks: StudentTaskSummary[];
  maxAttempts: number | null;
  opensAt: string | null;
  closesAt: string | null;
  totalPoints: number;
}

// GET /api/student/exams/:examId — read-only, never leaks a prior attempt's
// evaluation.
export interface StudentExamState {
  exam: StudentExamDetail;
  attempt: StudentAttempt | null;
  // The server's clock when it answered (src/lib/serverClock.ts).
  serverNow: string;
  attemptsUsed: number;
  canStartNew: boolean;
}

export interface StudentTestCase {
  id: string;
  input: string;
  order: number;
  isSample: boolean;
  // Only ever populated for sample test cases.
  expectedOutput?: string;
  // C, Java, Python tasks: in the program's folder when it starts, and what it must leave
  // there (`content` of a sample's only).
  files: TaskFile[];
  expectedFiles: { name: string; content?: string }[];
}

export interface StudentTask {
  id: string;
  examId: string;
  order: number;
  title: string;
  statementMarkdown: string;
  language: Language;
  starterCode: string | null;
  points: number;
  // 入力補完 in the editor (the exam's setting).
  editorCompletion: boolean;
  testCases: StudentTestCase[];
}

// Client-reported editor metrics, accumulated over the whole time the student
// spends on a task, saved with each draft.
export interface TaskDraftMetrics {
  keystrokeCount: number;
  pasteCount: number;
  pastedCharCount: number;
  timeSpentSeconds: number;
}

export interface StudentTaskDraft extends TaskDraftMetrics {
  code: string;
}

export interface StudentTaskResponse {
  task: StudentTask;
  // Changes with anything of `task` (a correction made during the exam).
  taskVersion: string;
  // Changes only with what the student reads of the task.
  statementVersion: string;
  // The current attempt's saved draft for this task, if any.
  draft: StudentTaskDraft | null;
}

// Judging types shared with the server (shared/judging.d.ts).
export type { OverallStatus, PerTestCaseResult, PerTestCaseStatus } from '../../shared/judging.js';

export interface JudgeVerdict {
  overallStatus: OverallStatus;
  results: PerTestCaseResult[];
  score: number;
}

export interface JudgeOutcome {
  testCaseId: string;
  stage: 'success' | 'runtime_error' | 'tle' | 'mle';
  stdout: string;
  timeMs?: number;
  files?: ProducedFile[];
}

// ---- final submission / review ----

interface AttemptReviewTask {
  id: string;
  order: number;
  title: string;
  points: number;
  language: Language;
  hasDraft: boolean;
  draftCode: string | null;
}

// GET /api/student/exams/:examId/attempt — the review page before the final
// submit. The judge grades the saved drafts afterwards; nothing runs here.
export interface AttemptReview {
  attempt: { id: string; attemptNumber: number; startedAt: string; deadline: string };
  serverNow: string;
  // Time is up, but the auto-submit waits until then: the server was down
  // and a teacher may still extend the time.
  heldUntil: string | null;
  // How many more times the exam can be taken after this submit (null = no limit).
  attemptsLeftAfter: number | null;
  exam: { id: string; title: string; totalPoints: number };
  tasks: AttemptReviewTask[];
}

export interface ExamResultPerTask {
  taskId: string;
  status: OverallStatus | null;
  score: number;
  // The teacher's comment on this answer.
  feedback: string | null;
}

// GET /api/student/exams/:examId/result — the latest submitted attempt.
export interface StudentCodeClaim {
  taskId: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  reply: string;
  createdAt: string;
}

export interface StudentExamResult {
  exam: { id: string; title: string; tasks: StudentTaskSummary[]; totalPoints: number };
  attempt: {
    id: string;
    attemptNumber: number;
    // null while the attempt is still being graded.
    score: number | null;
    submittedAt: string;
    startedAt: string;
    // 講評: the teacher's comment on the whole attempt.
    feedback: string | null;
  } | null;
  // 未保存コードの申告 of that attempt, one per task at most.
  claims: StudentCodeClaim[];
  canClaim: boolean;
  // What teachers wrote on earlier attempts, the newest first.
  pastFeedback: {
    attemptNumber: number;
    feedback: string | null;
    items: { kind: 'comment' | 'reply'; taskOrder: number; taskTitle: string; text: string }[];
  }[];
  perTask: ExamResultPerTask[];
  attemptsUsed: number;
  maxAttempts: number | null;
  canRetake: boolean;
  // The latest attempt is submitted and still being graded on the judge.
  grading: boolean;
  // The teacher released each task's detail (StudentResultTaskPage).
  resultsReleased: boolean;
  // Submitted, but the teacher returns scores, verdicts and comments later.
  scoresHeld: boolean;
  // Last time a teacher released or wrote something (the 返却あり mark).
  returnedAt: string | null;
  // 0 = currently running, >= 1 = 1-based queue position, null = unknown.
  // Present while `grading` is true.
  queuePosition?: number | null;
  gradingTotal?: number | null;
}

// One test case in a released result. A hidden one carries only its verdict
// (and the non-revealing WA hint), never its input / expected / actual output.
export interface StudentResultTestCase {
  number: number;
  isSample: boolean;
  status: PerTestCaseStatus | null;
  timeMs: number | null;
  hint: string | null;
  input: string | null;
  expectedOutput: string | null;
  actualOutput: string | null;
}

// GET /api/student/exams/:examId/result/tasks/:taskId — one task of the
// latest submitted attempt, once the teacher released the results.
export interface StudentResultTask {
  exam: { id: string; title: string };
  attemptNumber: number;
  task: {
    id: string;
    order: number;
    title: string;
    statementMarkdown: string;
    language: Language;
    points: number;
  };
  submitted: boolean;
  overallStatus: OverallStatus | null;
  score: number;
  code: string | null;
  feedback: string | null;
  testCases: StudentResultTestCase[];
  // available: `solution` is set; not-released: the teacher hasn't released
  // solutions; after-attempts: released, but shown once this student can't
  // start another attempt; none: released, but the task has no solution.
  solutionState: 'available' | 'not-released' | 'after-attempts' | 'none';
  solution: { language: Language; code: string } | null;
}
