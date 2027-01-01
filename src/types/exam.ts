import type { TaskFile } from '../../shared/taskFiles.js';
import type {
  ComparisonMode,
  Language,
  OverallStatus,
  PerTestCaseResult,
  PerTestCaseStatus,
} from '../../shared/judging.js';
import type * as Api from '../../shared/apiTypes.js';

// Responses described once for both sides (shared/apiTypes.d.ts).
export type {
  AttemptState,
  CourseDashboardSummary,
  CourseExamAnalytics,
  CoursePracticeAnalytics,
  ExamNotice,
  PracticeStats,
  PracticeStudentRow,
  PracticeStudentTaskCell,
  SignalReview,
  PracticeTaskStats,
  ResultObjective,
  StudentResultRow,
  StudentTaskCell,
  TaskFailures,
  TaskResultColumn,
  TeacherDashboardSummary,
} from '../../shared/apiTypes.js';

// Judging types shared with the server (shared/judging.d.ts).
export type { ComparisonMode, Language, PerTestCaseStatus };

export type ExamStatus = 'DRAFT' | 'PUBLISHED';
// EXAM: the existing timed/attempt-limited flow. PRACTICE: untimed,
// unlimited-retry learning support — see CLAUDE.md "演習モード".
export type ExamMode = 'EXAM' | 'PRACTICE';

export interface ExamSummary {
  id: string;
  title: string;
  description: string | null;
  // null for a PRACTICE-mode exam (meaningless there).
  timeLimitMinutes: number | null;
  mode: ExamMode;
  status: ExamStatus;
  // お試し試験 (left out of the dashboards' averages).
  isTrial: boolean;
  createdAt: string;
  updatedAt: string;
  taskCount: number;
  courseId: string | null;
  courseName: string | null;
  courseArchived: boolean;
  opensAt: string | null;
  closesAt: string | null;
  // 目安の期限 (practice sets).
  dueAt: string | null;
  // Students whose scores wait for the 返却.
  toReturn: number;
  // Whether the caller may edit it (creator, co-editor or administrator —
  // server/src/lib/examAccess.ts); other teachers only view.
  canEdit: boolean;
}

export interface TaskSummary {
  id: string;
  order: number;
  title: string;
  points: number;
  language: Language;
  // 学習のねらい this task serves (one of ExamDetail.objectives), or null.
  objectiveId: string | null;
  comparisonMode: ComparisonMode;
  floatTolerance: number;
  allowPartialCredit: boolean;
  aiHintEnabled: boolean;
  aiHintMaxStage: number;
  _count: {
    testCases: number;
    samples: number;
    solutions: number;
  };
}

export interface ExamDetail {
  id: string;
  title: string;
  description: string | null;
  // null for a PRACTICE-mode exam (meaningless there).
  timeLimitMinutes: number | null;
  mode: ExamMode;
  // How many times a student may take this exam. null = unlimited.
  maxAttempts: number | null;
  // ISO datetimes or null. Before opensAt the exam is visible but not
  // startable; after closesAt no new attempt may start.
  opensAt: string | null;
  closesAt: string | null;
  // Class scoping. null → visible to every student.
  courseId: string | null;
  // Default Task.language for new tasks created in this exam. Only used at
  // task-creation time — never retroactive, and each task's own language
  // stays freely editable regardless of this value.
  defaultLanguage: Language;
  status: ExamStatus;
  // EXAM only: students may see their submissions' detail / the model
  // solutions (after their last possible attempt).
  resultsReleased: boolean;
  solutionsReleased: boolean;
  // お試し試験 (EXAM only): graded, but left out of the dashboards' averages.
  isTrial: boolean;
  // 入力補完 in the students' code editor (src/runner/monacoCompletions.ts).
  editorCompletion: boolean;
  // EXAM only: students may open practice tasks and earlier results meanwhile.
  practiceDuringExam: boolean;
  // EXAM only: each student gets the tasks in an order of their own.
  shuffleTasks: boolean;
  // 開始の合言葉 (EXAM only); null = none.
  startCode: string | null;
  // PRACTICE only: 目安の期限; submits stay open after it.
  dueAt: string | null;
  // EXAM only: scores and verdicts wait for the 返却.
  scoresHeld: boolean;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  tasks: TaskSummary[];
  // 学習のねらい, in order (teacher-only; never sent to students).
  objectives: ExamObjective[];
  createdBy: ExamTeacher;
  // Co-editors: teachers besides the creator who may edit this exam.
  editors: ExamTeacher[];
  // The caller's access (server/src/lib/examAccess.ts).
  canEdit: boolean;
  // Adding / removing co-editors: the creator and administrators.
  canManageEditors: boolean;
}

// What the 設定 tab edits, and what an import can change.
export type ExamSettings = Pick<
  ExamDetail,
  | 'title' | 'description' | 'mode' | 'status' | 'courseId' | 'timeLimitMinutes' | 'maxAttempts' | 'defaultLanguage'
  | 'opensAt' | 'closesAt' | 'dueAt' | 'startCode' | 'editorCompletion' | 'practiceDuringExam' | 'shuffleTasks' | 'isTrial'
  | 'scoresHeld' | 'resultsReleased' | 'solutionsReleased'
>;

// One 学習のねらい of an exam (server/src/lib/examObjectives.ts).
export interface ExamObjective {
  id: string;
  // 単元 (e.g. 条件分岐); may be empty.
  unit: string;
  description: string;
}

export interface ExamTeacher {
  id: string;
  studentNumber: string;
  displayName: string;
}

export interface TestCase {
  id: string;
  taskId: string;
  input: string;
  expectedOutput: string;
  isSample: boolean;
  order: number;
  timeLimitMs: number;
  memoryLimitMb: number;
  // C, Java, Python tasks: in the program's folder when it starts, and what it must leave.
  files: TaskFile[];
  expectedFiles: TaskFile[];
}

export interface Solution {
  id: string;
  taskId: string;
  language: Language;
  code: string;
}

// 誤答例: a program with a typical mistake the test cases should catch.
export interface WrongAnswer {
  note: string;
  code: string;
}

export interface TaskDetail {
  id: string;
  examId: string;
  order: number;
  title: string;
  statementMarkdown: string;
  // The single language this task must be answered in.
  language: Language;
  starterCode: string | null;
  points: number;
  // How this task's test-case outputs are compared.
  comparisonMode: ComparisonMode;
  floatTolerance: number;
  // When true, the score is proportional to the fraction of test cases
  // (sample + hidden) that passed, rounded to the nearest point — instead of
  // all-or-nothing on a clean AC. Still 0 on a compile error.
  allowPartialCredit: boolean;
  // Task-bank fields: free-form labels + whether other teachers can find this
  // task via the shared bank search (a discovery flag, not access control —
  // see CLAUDE.md).
  tags: string[];
  isPublic: boolean;
  // Practice-mode staged AI hint panel opt-in — no effect on the timed exam
  // flow (StudentTaskPage never renders the hint panel regardless).
  aiHintEnabled: boolean;
  // How many of the 3 fixed hint stages (1-3) are exposed when enabled.
  aiHintMaxStage: number;
  // For students who solved it (PRACTICE).
  explanationMarkdown: string;
  solutionAfterSolved: boolean;
  // 学習のねらい this task serves (one of `objectives`), or null.
  objectiveId: string | null;
  createdAt: string;
  testCases: TestCase[];
  solutions: Solution[];
  wrongAnswers: WrongAnswer[];
  // Whether the caller may edit its exam (see ExamDetail.canEdit).
  canEdit: boolean;
  // Its exam's title (GET /api/tasks/:taskId only; for the breadcrumbs).
  examTitle?: string;
  // Its exam's mode (GET /api/tasks/:taskId only): AI hints are offered only
  // in PRACTICE, so the editor disables that setting for an EXAM task.
  examMode?: ExamMode;
  examPublished?: boolean;
  // Its exam's 入力補完 setting (GET /api/tasks/:taskId only): the task
  // preview's editor follows it.
  examEditorCompletion?: boolean;
  // Its exam's 学習のねらい (GET /api/tasks/:taskId only).
  objectives?: ExamObjective[];
  // Its exam's tasks in order, itself included (GET /api/tasks/:taskId only).
  siblings?: { id: string; title: string }[];
}

// One row in a GET /api/task-bank search result.
export interface TaskBankEntry {
  id: string;
  title: string;
  statementPreview: string;
  language: Language;
  points: number;
  tags: string[];
  isPublic: boolean;
  testCaseCount: number;
  examId: string;
  examTitle: string;
  ownerName: string;
  // Whether the caller owns this task's exam (vs. seeing it because it's
  // someone else's public task).
  mine: boolean;
  createdAt: string;
  // Aggregate use of this exact task so far (no per-student data).
  stats: {
    examSubmissions: number;
    examAccepted: number;
    practiceStudents: number;
    practiceSolvedStudents: number;
  };
  // Older copies of the same task, newest first (e.g. last year's).
  pastVersions: Pick<TaskBankEntry, 'id' | 'title' | 'examTitle' | 'ownerName' | 'createdAt' | 'stats'>[];
}

export type TaskBankScope = 'all' | 'editable' | 'mine' | 'public';
export type TaskBankTagMatch = 'any' | 'all';
export type TaskBankSort = 'newest' | 'title' | 'points';

export type SubmissionOverallStatus = OverallStatus;

export interface ExamResults extends Api.ExamResults {
  // canEdit: whether the caller may change accommodations or 差し戻し (see ExamDetail.canEdit).
  exam: Api.ExamResults['exam'] & { canEdit: boolean };
}

export interface SubmissionDetailTestCase {
  id: string;
  order: number;
  input: string;
  expectedOutput: string;
  isSample: boolean;
  files: TaskFile[];
  expectedFiles: TaskFile[];
}

// A persisted per-test result as the teacher's submission detail shows it.
export type SubmissionDetailResult = PerTestCaseResult;

export interface SubmissionDetailTask {
  taskId: string;
  title: string;
  order: number;
  points: number;
  language: Language;
  submitted: boolean;
  // Graded before the task's test cases / points / comparison last changed.
  stale: boolean;
  // null when not submitted.
  submissionId: string | null;
  // The teacher's comment the student sees on their result page.
  feedback: string | null;
  overallStatus: SubmissionOverallStatus | null;
  score: number;
  code: string | null;
  // Editor metrics of that submission; null when not submitted.
  keystrokeCount: number | null;
  pasteCount: number | null;
  pastedCharCount: number | null;
  timeSpentSeconds: number | null;
  results: SubmissionDetailResult[];
  testCases: SubmissionDetailTestCase[];
}

// 未保存コードの申告 (server/src/lib/codeClaims.ts), as the results page lists it.
export interface CodeClaim {
  id: string;
  studentId: string;
  studentNumber: string;
  displayName: string;
  taskId: string;
  taskTitle: string;
  taskOrder: number;
  points: number;
  attemptNumber: number;
  // The attempt that counts as the grade now.
  gradedAttempt: number | null;
  code: string;
  note: string;
  // By the student's device clock.
  savedAt: string;
  createdAt: string;
  endedAt: string;
  // The last draft that reached the server.
  lastSavedAt: string | null;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  reply: string;
  // What was submitted (for an accepted one: before it was replaced).
  submittedCode: string | null;
  submittedScore: number | null;
  acceptedScore: number | null;
}

export interface SubmissionDetailAttempt {
  id: string;
  // 講評: the comment on the whole attempt.
  feedback: string | null;
  attemptNumber: number;
  score: number;
  startedAt: string;
  submittedAt: string | null;
}

// GET /api/exams/:examId/students/:studentId/submission-detail[?attempt=N] —
// one submitted attempt (default: the latest, which is the grade), with code +
// per-test-case outcomes, plus every submitted attempt for drill-down.
export interface SubmissionDetail {
  attemptNumber: number | null;
  latestAttemptNumber: number | null;
  attempts: SubmissionDetailAttempt[];
  tasks: SubmissionDetailTask[];
  // 操作の記録 of the shown attempt, per task (only tasks with a record).
  activity: TaskActivity[];
}

export interface PracticeHistoryEntry {
  id: string;
  language: Language;
  code: string;
  overallStatus: SubmissionOverallStatus;
  score: number;
  submittedAt: string;
  // The verdict when submitted, if a regrade changed it.
  beforeRegrade: { status: SubmissionOverallStatus; score: number } | null;
  // The teacher's comment on it.
  feedback: string | null;
}

export interface RegradeOutcome {
  studentId: string;
  studentNumber: string;
  displayName: string;
  attemptNumber: number | null;
  taskId: string;
  taskTitle: string;
}

// A regrade running in the background (server/src/lib/regrade.ts).
export interface RegradeJob {
  id: string;
  status: 'RUNNING' | 'DONE';
  total: number;
  done: number;
  regraded: number;
  changes: (RegradeOutcome & {
    from: { status: SubmissionOverallStatus; score: number };
    to: { status: SubmissionOverallStatus; score: number };
  })[];
  failures: RegradeOutcome[];
}

export interface TaskUsage {
  examStatus: 'DRAFT' | 'PUBLISHED';
  examMode: ExamMode;
  inProgress: number;
  submissions: number;
  stale: number;
}

// One practice submission's per-test outcomes, loaded when it is opened.
export interface PracticeSubmissionResults {
  results: SubmissionDetailResult[];
  testCases: SubmissionDetailTestCase[];
}

export interface PracticeHistory {
  task: { id: string; title: string; points: number };
  submissions: PracticeHistoryEntry[];
  // 操作の記録 of the student on this task; null if none.
  activity: TaskActivity | null;
}

// 操作の記録 (server/src/lib/activityLog.ts, src/lib/activityTracker.ts).
export type ActivityEventType = 'COPY' | 'CUT' | 'PAGE_COPY' | 'PASTE_INTERNAL' | 'PASTE_EXTERNAL' | 'LEAVE' | 'RUN';

export interface ActivityEvent {
  at: string;
  type: ActivityEventType;
  chars?: number;
  seconds?: number;
  status?: SubmissionOverallStatus;
}

export interface TaskActivity extends Api.ActivitySummary {
  taskId: string;
  events: ActivityEvent[];
}

// What deleting an exam or task takes with it (students' work, irreversibly).
export interface DeletionImpact {
  students: number;
  submissions: number;
  // An exam's: students answering right now.
  answering?: number;
}
