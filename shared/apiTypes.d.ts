// Responses of the API that both sides describe: the server builds them, the
// frontend reads them. Types only (import them with `import type`).
//
// `Time` is how a date and time is held: a `Date` on the server
// (`StudentResultRow<Date>`), the ISO string JSON turns it into on the
// frontend (the default).
import type { AttemptSignal } from './attemptSignals.js';
import type { Language, OverallStatus } from './judging.js';

// Where a student's newest attempt stands.
export type AttemptState = 'NOT_STARTED' | 'IN_PROGRESS' | 'GRADING' | 'SUBMITTED';

export interface ActivitySummary {
  copyCount: number;
  cutCount: number;
  pageCopyCount: number;
  internalPasteCount: number;
  externalPasteCount: number;
  externalPastedChars: number;
  leaveCount: number;
  leaveSeconds: number;
  // 実行 on the task page (自由入力で実行 isn't one), and those that weren't AC.
  runCount: number;
  failedRunCount: number;
  // Pastes from outside right after coming back to the page.
  pasteAfterLeaveCount: number;
  // Older events whose time was let go (the counts still include them).
  droppedEvents: number;
}

// What teachers noted on a student's 気になる点.
export interface SignalReview<Time = string> {
  note: string;
  // Who changed it last; null when the account is gone.
  reviewedBy: string | null;
  reviewedAt: Time;
}

export interface TaskResultColumn {
  id: string;
  title: string;
  order: number;
  points: number;
  // Submissions graded before the task's settings last changed.
  staleCount: number;
  // The 学習のねらい it serves (one of `objectives`).
  objectiveId: string | null;
}

export interface ResultObjective {
  id: string;
  unit: string;
  description: string;
}

export type TaskFailureStatus = 'WA' | 'RE' | 'TLE' | 'MLE';

// GET /api/exams/:examId/tasks/:taskId/failures (server/src/lib/taskFailures.ts)
export interface TaskFailures {
  // Of an exam every graded submission's; of a practice set the newest of
  // those who haven't solved it.
  verdicts: { status: OverallStatus; count: number }[];
  testCases: {
    id: string;
    order: number;
    isSample: boolean;
    // These and the outputs are cut at 2000 characters.
    input: string;
    expectedOutput: string;
    judged: number;
    passed: number;
    failures: { status: TaskFailureStatus; count: number }[];
    failedStudentIds: string[];
    // The commonest first, at most 5.
    wrongOutputs: { output: string; count: number }[];
  }[];
}

export interface StudentTaskCell<Time = string> {
  taskId: string;
  status: OverallStatus | null;
  score: number;
  submittedAt: Time | null;
  keystrokeCount: number | null;
  pasteCount: number | null;
  pastedCharCount: number | null;
  timeSpentSeconds: number | null;
  hasFeedback: boolean;
}

export interface StudentResultRow<Time = string> {
  id: string;
  studentNumber: string;
  displayName: string;
  // false = taken off the course after taking the exam (履修外).
  enrolled: boolean;
  // Where the newest attempt stands; the scores are the latest graded one's.
  state: AttemptState;
  inProgress: {
    attemptNumber: number;
    startedAt: Time;
    deadline: Time | null;
    draftedTasks: number;
    lastSavedAt: Time | null;
  } | null;
  results: StudentTaskCell<Time>[];
  totalScore: number;
  lastSubmittedAt: Time | null;
  startedAt: Time | null;
  elapsedSeconds: number | null;
  // Number of finished (submitted) attempts. The row's status/score reflect
  // the latest one.
  attemptCount: number;
  // Per-student time accommodation for this exam, in minutes (0 if none).
  extraMinutes: number;
  // Per-student extra attempts on top of the exam's maxAttempts (0 if none).
  extraAttempts: number;
  // この生徒の受付終了, later than the exam's (a make-up exam); null = none.
  lateClosesAt: Time | null;
  // Newest attempt submitted and still being graded on the judge.
  grading: boolean;
  // 操作の記録 of the graded attempt, summed over its tasks; null without one.
  activity: ActivitySummary | null;
  // 受験した端末 of every attempt, the unfinished one included.
  devices: AttemptDeviceView<Time>[];
  // With shuffleTasks: the exam's own numbers of the tasks in the order this student sees them.
  taskNumbers: number[] | null;
  // The attempt the scores and 気になる点 are of.
  gradedAttemptId: string | null;
  gradedAttemptNumber: number | null;
  // 気になる点 of the graded attempt (shared/attemptSignals.js); empty without one.
  signals: AttemptSignal[];
  signalReview: SignalReview<Time> | null;
}

// One browser at one address an attempt was answered from (server/src/lib/attemptDevices.ts).
export interface AttemptDeviceView<Time = string> {
  attemptNumber: number;
  // The student's browsers counted from 1, in the order they were first seen.
  device: number;
  ip: string;
  userAgent: string;
  firstSeenAt: Time;
  lastSeenAt: Time;
}

// 受験中の連絡: a teacher's message to everyone taking the exam.
export interface ExamNotice<Time = string> {
  id: string;
  body: string;
  createdAt: Time;
}

export interface ExamResults<Time = string> {
  exam: {
    id: string;
    title: string;
    maxAttempts: number | null;
    closesAt: Time | null;
    resultsReleased: boolean;
    solutionsReleased: boolean;
    // The students don't see scores and verdicts yet.
    scoresHeld: boolean;
    shuffleTasks: boolean;
  };
  notices: ExamNotice<Time>[];
  // The server was started a moment ago: attempts past their deadline are
  // finalized only from then on, so they can still be extended.
  settlingHeldUntil: Time | null;
  objectives: ResultObjective[];
  tasks: TaskResultColumn[];
  students: StudentResultRow<Time>[];
}

// GET /api/exams/:examId/practice-stats — activity overview of a PRACTICE-mode
// exam (server/src/lib/practiceStats.ts).
export interface PracticeTaskStats {
  id: string;
  title: string;
  order: number;
  points: number;
  submissionCount: number;
  submitterCount: number;
  solvedCount: number;
  // Submissions a regrade would run again because the settings changed.
  staleCount: number;
  objectiveId: string | null;
}

export interface PracticeStudentTaskCell<Time = string> {
  taskId: string;
  submissionCount: number;
  solved: boolean;
  // Which submission was the first AC (1-based); null while unsolved.
  attemptsToSolve: number | null;
  // When that was.
  solvedAt: Time | null;
  bestScore: number | null;
  lastStatus: OverallStatus | null;
  lastSubmittedAt: Time | null;
}

export interface PracticeStudentRow<Time = string> {
  id: string;
  studentNumber: string;
  displayName: string;
  // false = taken off the course after working on the set (履修外).
  enrolled: boolean;
  tasks: PracticeStudentTaskCell<Time>[];
  solvedCount: number;
  // Solved by the set's 目安の期限; null without one.
  onTimeCount: number | null;
  submissionCount: number;
  lastSubmittedAt: Time | null;
  // 操作の記録 summed over the set's tasks; null if none.
  activity: ActivitySummary | null;
  signals: AttemptSignal[];
  signalReview: SignalReview<Time> | null;
}

export interface PracticeStats<Time = string> {
  // canEdit is set by the route.
  exam: { id: string; title: string; courseId: string | null; dueAt: Time | null; canEdit?: boolean };
  objectives: ResultObjective[];
  tasks: PracticeTaskStats[];
  students: PracticeStudentRow<Time>[];
}

// GET /api/courses/:courseId/grades — a course's students × its exams and
// practice sets (server/src/lib/courseGrades.ts).
export interface CourseGradeItem<Time = string> {
  id: string;
  title: string;
  mode: 'EXAM' | 'PRACTICE';
  published: boolean;
  notYetOpen: boolean;
  // 目安の期限 of a practice set.
  dueAt: Time | null;
  taskCount: number;
  totalPoints: number;
  // Of the enrolled students, in %: the scores of those who have one, or
  // everyone's solved tasks (practice).
  averageRate: number | null;
  // Why the scores may still change: submissions graded before the task's
  // settings changed, 未保存コードの申告 without a decision, attempts being graded.
  staleCount: number;
  pendingClaims: number;
  gradingCount: number;
}

export interface CourseGradeCell<Time = string> {
  // The newest attempt's; SUBMITTED for a practice set with a submission.
  state: AttemptState;
  // The latest graded attempt's (exams).
  score: number | null;
  // Solved tasks (practice sets).
  solved: number | null;
  // … by its 目安の期限; null without one.
  solvedOnTime: number | null;
  submissionCount: number;
  lastSubmittedAt: Time | null;
  // 気になる点 of the graded attempt, or of the practice set.
  signals: AttemptSignal[];
  signalReview: SignalReview<Time> | null;
}

export interface CourseGradeRow<Time = string> {
  id: string;
  studentNumber: string;
  displayName: string;
  // false = 履修外, listed for their records.
  enrolled: boolean;
  // A disabled account: only what it has records of counts.
  disabled: boolean;
  // Exams not taken and practice sets without a submission.
  missingCount: number;
  // Exams and practice sets with a 要確認 / 支援 mark not yet 確認済み.
  checkCount: number;
  supportCount: number;
  // One per item, in the items' order.
  cells: CourseGradeCell<Time>[];
}

export interface CourseGrades<Time = string> {
  course: { id: string; name: string; term: string | null; archived: boolean };
  items: CourseGradeItem<Time>[];
  students: CourseGradeRow<Time>[];
}

// GET /api/courses/:courseId/students/:studentId/record
export interface CourseStudentItem<Time = string> extends CourseGradeItem<Time> {
  cell: CourseGradeCell<Time>;
  attempts: {
    attemptNumber: number;
    status: AttemptState;
    score: number | null;
    submittedAt: Time | null;
    // 講評, the comment on the whole attempt.
    feedback: string | null;
  }[];
  comments: { attemptNumber: number; taskOrder: number; taskTitle: string; comment: string }[];
  // A practice set's tasks (none for an exam).
  tasks: { order: number; title: string; submissionCount: number; solved: boolean }[];
  // An exam's tasks in the graded attempt (none without one); null = not submitted.
  results: { order: number; title: string; points: number; status: OverallStatus | null; score: number }[];
}

export interface CourseStudentRecord<Time = string> {
  course: CourseGrades['course'];
  student: Omit<CourseGradeRow, 'cells'>;
  items: CourseStudentItem<Time>[];
  // Their neighbours in the 成績一覧, by student number.
  previous: { id: string; displayName: string } | null;
  next: { id: string; displayName: string } | null;
}

export interface CourseExamAnalytics {
  id: string;
  title: string;
  taskCount: number;
  totalPoints: number;
  submittedCount: number;
  gradingCount: number;
  avgScore: number | null;
  avgRate: number | null;
  // The students the rate is of: enabled ones, and disabled ones with records.
  targetedCount: number;
  submissionRate: number;
}

export interface CoursePracticeAnalytics {
  id: string;
  title: string;
  taskCount: number;
  totalPoints: number;
  activeStudentCount: number;
  completedStudentCount: number;
  targetedCount: number;
  avgProgressRate: number;
  totalSubmissions: number;
}

export interface CourseDashboardSummary {
  id: string | null;
  name: string;
  term: string | null;
  studentCount: number;
  exams: CourseExamAnalytics[];
  practices: CoursePracticeAnalytics[];
}

export interface TeacherDashboardSummary {
  overview: {
    totalCourses: number;
    totalStudents: number;
    publishedExams: number;
    publishedPractices: number;
    draftCount: number;
  };
  courses: CourseDashboardSummary[];
}

export interface StudentAttemptRecord<Time = string> {
  attemptNumber: number;
  submittedAt: Time | null;
  grading: boolean;
  score: number | null;
}

export interface StudentExamSummary<Time = string> {
  // Practice tasks and earlier results may be opened while taking it.
  practiceDuringExam: boolean;
  // Starting a new attempt asks for the 合言葉.
  needsStartCode: boolean;
  id: string;
  title: string;
  description: string | null;
  courseId: string | null;
  courseName: string | null;
  createdAt: Time;
  timeLimitMinutes: number;
  taskCount: number;
  totalPoints: number;
  // Distinct languages used by this exam's tasks (order not meaningful).
  languages: Language[];
  // null = unlimited retakes.
  maxAttempts: number | null;
  // ISO datetimes or null.
  opensAt: Time | null;
  closesAt: Time | null;
  notYetOpen: boolean;
  closed: boolean;
  // Finished (submitted) attempts so far.
  attemptsUsed: number;
  // The student has an attempt currently in progress.
  hasInProgress: boolean;
  // The latest attempt is submitted and still being graded on the judge.
  grading: boolean;
  // Can enter the exam right now — within the schedule window, and either to
  // resume an in-progress attempt or start a fresh one within the retake limit.
  canStart: boolean;
  // Score of the latest submitted attempt, or null if never submitted.
  latestScore: number | null;
  // The teacher returns the scores later: none are shown until then.
  scoresHeld: boolean;
  // Last time a teacher released or wrote something about it (返却あり).
  returnedAt: Time | null;
  // Published in the last few days and never started (新着).
  isNew: boolean;
  // お試し試験: graded, but not counted in the dashboard's record.
  isTrial: boolean;
  // When latestScore was submitted (null with no score shown).
  latestSubmittedAt: Time | null;
  // The class's average score — only after the results are released and
  // with enough graded students (server: CLASS_AVERAGE_MIN_STUDENTS).
  classAverageScore: number | null;
  // 受験の記録: every finished attempt, oldest first (score null while it's
  // being graded or while a retake is in progress).
  attempts: StudentAttemptRecord<Time>[];
}

// GET /api/student/assist/courses — the courses the caller is a TA of
// (server/src/lib/assistants.ts), with their published exams.
export interface AssistedCourse<Time = string> {
  id: string;
  name: string;
  term: string | null;
  exams: {
    id: string;
    title: string;
    mode: 'EXAM' | 'PRACTICE';
    opensAt: Time | null;
    closesAt: Time | null;
    dueAt: Time | null;
  }[];
}

// GET /api/student/assist/exams/:examId — how far the students are; no score,
// verdict or code.
export type AssistantView<Time = string> =
  | {
      mode: 'EXAM';
      title: string;
      taskCount: number;
      students: {
        studentNumber: string;
        displayName: string;
        state: AttemptState;
        // Of the attempt under way.
        startedAt: Time | null;
        deadline: Time | null;
        submittedAt: Time | null;
      }[];
    }
  | {
      mode: 'PRACTICE';
      title: string;
      tasks: { id: string; title: string; order: number }[];
      students: {
        studentNumber: string;
        displayName: string;
        lastSubmittedAt: Time | null;
        tasks: { taskId: string; solved: boolean; submissionCount: number }[];
      }[];
    };

/** 管理者メニュー「実行環境の配信」 (server/src/lib/runtimes.ts). */
export interface RuntimeItem {
  id: 'monaco' | 'pyodide' | 'clang';
  version: string;
  state: 'ok' | 'missing' | 'damaged';
  files: number;
  bytes: number;
  /** Why the last download failed. */
  error?: string;
}

export interface RuntimeHosting<Time = Date> {
  /** The served frontend loads them from this server. */
  selfHosted: boolean;
  running: boolean;
  /** 0 = no automatic check. */
  intervalHours: number;
  checkedAt: Time | null;
  items: RuntimeItem[];
  /** The check itself failed. */
  error: string | null;
}
