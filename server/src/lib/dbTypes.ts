// Row types of the database tables (the schema is db/migrations). A
// `SELECT *` from a table returns these; a column added by a migration must
// be added here too. Enum columns are string unions: the judging ones
// (Language, ComparisonMode, SubmissionStatus) come from shared/judging.js,
// and test/integration/schema.test.ts checks every union against the
// database's enum labels.
import type { TaskFile } from '../../../shared/taskFiles.js';
import type { ComparisonMode, Language, OverallStatus } from '../../../shared/judging.js';

export type { ComparisonMode, Language };
export type SubmissionStatus = OverallStatus;

export const ROLES = ['STUDENT', 'TEACHER'] as const;
export type Role = (typeof ROLES)[number];
export const EXAM_STATUSES = ['DRAFT', 'PUBLISHED'] as const;
export type ExamStatus = (typeof EXAM_STATUSES)[number];
export const EXAM_MODES = ['EXAM', 'PRACTICE'] as const;
export type ExamMode = (typeof EXAM_MODES)[number];
export const ATTEMPT_STATUSES = ['IN_PROGRESS', 'SUBMITTED', 'GRADING'] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];
export const RESET_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ResetRequestStatus = (typeof RESET_REQUEST_STATUSES)[number];
export const CLAIM_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

// users
export interface User {
  id: string;
  studentNumber: string;
  passwordHash: string;
  displayName: string;
  role: Role;
  createdAt: Date;
  mustChangePassword: boolean;
  initialPassword: string | null;
  isAdmin: boolean;
  // Can't sign in since then; null = active.
  disabledAt: Date | null;
}

// recovery_codes
export interface RecoveryCode {
  id: string;
  userId: string;
  codeHash: string;
  usedAt: Date | null;
  createdAt: Date;
}

// password_reset_requests
export interface PasswordResetRequest {
  id: string;
  userId: string;
  status: ResetRequestStatus;
  createdAt: Date;
  resolvedAt: Date | null;
  resolvedById: string | null;
}

// courses
export interface Course {
  id: string;
  name: string;
  term: string | null;
  createdById: string;
  createdAt: Date;
  // 自分のコードを保存 has the statements, too.
  statementsInExport: boolean;
  // Finished: it and its exams are out of the lists, figures and students' pages.
  archivedAt: Date | null;
}

// enrollments
export interface Enrollment {
  id: string;
  courseId: string;
  userId: string;
  createdAt: Date;
}

// exam_time_extensions
export interface ExamTimeExtension {
  id: string;
  examId: string;
  studentId: string;
  extraMinutes: number;
  createdAt: Date;
  updatedAt: Date;
}

// exam_editors
export interface ExamEditor {
  id: string;
  examId: string;
  userId: string;
  createdAt: Date;
}

// exam_late_access
export interface ExamLateAccess {
  examId: string;
  studentId: string;
  closesAt: Date;
}

// exam_notices
export interface ExamNoticeRow {
  id: string;
  examId: string;
  body: string;
  createdById: string | null;
  createdAt: Date;
}

// exam_attempt_grants
export interface ExamAttemptGrant {
  id: string;
  examId: string;
  studentId: string;
  extraAttempts: number;
  createdAt: Date;
  updatedAt: Date;
}

// sessions
export interface Session {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revoked: boolean;
  createdAt: Date;
}

// exams
export interface Exam {
  id: string;
  // Who saved it last (PATCH / PUT); null since before that was kept.
  updatedById: string | null;
  title: string;
  description: string | null;
  timeLimitMinutes: number | null;
  status: ExamStatus;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
  maxAttempts: number | null;
  opensAt: Date | null;
  closesAt: Date | null;
  courseId: string | null;
  defaultLanguage: Language;
  mode: ExamMode;
  // The teacher let the students see their own submissions' detail / the
  // model solutions (lib/studentResultDetail.ts).
  resultsReleased: boolean;
  solutionsReleased: boolean;
  // Last DRAFT → PUBLISHED (set by a trigger), for the students' 新着 mark.
  publishedAt: Date | null;
  // お試し試験 (EXAM only): left out of the dashboards' averages.
  isTrial: boolean;
  // 入力補完 on the task pages (src/runner/monacoCompletions.ts).
  editorCompletion: boolean;
  practiceDuringExam: boolean;
  // EXAM only: each student gets the tasks in an order of their own (lib/taskOrder.ts).
  shuffleTasks: boolean;
  // 目安の期限 (PRACTICE only): submits stay open after it.
  dueAt: Date | null;
  // EXAM only: scores and verdicts wait for the teacher's 返却.
  scoresHeld: boolean;
  // Last time scores or the results' detail were released to the students.
  returnedAt: Date | null;
  // 開始の合言葉 (EXAM only; lib/startCode.ts). Never sent to a student.
  startCode: string | null;
}

// exam_attempts
export interface ExamAttempt {
  id: string;
  examId: string;
  studentId: string;
  startedAt: Date;
  attemptNumber: number;
  status: AttemptStatus;
  submittedAt: Date | null;
  score: number | null;
  // 講評: a teacher's comment on the whole attempt, shown to the student.
  feedback: string | null;
  feedbackAt: Date | null;
}

// code_claims (lib/codeClaims.ts)
export interface CodeClaim {
  id: string;
  attemptId: string;
  taskId: string;
  code: string;
  note: string;
  savedAt: Date;
  createdAt: Date;
  status: ClaimStatus;
  reply: string;
  decidedAt: Date | null;
  // The submission an accepted claim replaced (null: there was none).
  original: { code: string; overallStatus: SubmissionStatus; score: number } | null;
}

// task_drafts
export interface TaskDraft {
  id: string;
  attemptId: string;
  taskId: string;
  code: string;
  keystrokeCount: number;
  pasteCount: number;
  pastedCharCount: number;
  timeSpentSeconds: number;
  updatedAt: Date;
}

// tasks
export interface Task {
  // The task it was first copied from (task bank: versions of one task).
  originId: string | null;
  id: string;
  // Who saved it last (PATCH / PUT); null since before that was kept.
  updatedById: string | null;
  examId: string;
  order: number;
  title: string;
  statementMarkdown: string;
  points: number;
  createdAt: Date;
  language: Language;
  starterCode: string | null;
  comparisonMode: ComparisonMode;
  floatTolerance: number;
  allowPartialCredit: boolean;
  isPublic: boolean;
  tags: string[];
  aiHintEnabled: boolean;
  aiHintMaxStage: number;
  // 学習のねらい this task serves (an exam_objectives row of the same exam).
  objectiveId: string | null;
  // When what a verdict depends on last changed (set by triggers); null =
  // never since the column exists.
  gradingChangedAt: Date | null;
  // For students who solved it, PRACTICE only (lib/practiceExplanation.ts).
  explanationMarkdown: string;
  solutionAfterSolved: boolean;
}

// exam_objectives — 学習のねらい of an exam, written before its tasks
export interface ExamObjective {
  id: string;
  examId: string;
  order: number;
  unit: string;
  description: string;
  createdAt: Date;
  updatedAt: Date;
}

// submission_feedback — a teacher's comment on one submission
export interface SubmissionFeedback {
  id: string;
  submissionId: string;
  comment: string;
  authorId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// attempt_devices — 受験した端末 (lib/attemptDevices.ts)
export interface AttemptDevice {
  attemptId: string;
  deviceId: string;
  ip: string;
  userAgent: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

// signal_reviews — 気になる点 looked into (lib/signalReviews.ts)
export interface SignalReviewRow {
  id: string;
  examId: string;
  studentId: string;
  // null = a practice set.
  attemptId: string | null;
  reviewed: string[];
  note: string;
  reviewedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// wrong_answers — 誤答例 of a task (lib/wrongAnswers.ts)
export interface WrongAnswer {
  id: string;
  taskId: string;
  order: number;
  note: string;
  code: string;
}

// course_assistants — TA of a course (lib/assistants.ts)
export interface CourseAssistant {
  courseId: string;
  userId: string;
  createdAt: Date;
}

// practice_feedback — a teacher's comment on one practice submission
export interface PracticeFeedback {
  id: string;
  practiceSubmissionId: string;
  comment: string;
  authorId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// practice_notes — a student's private note on a practice task
export interface PracticeNote {
  id: string;
  studentId: string;
  taskId: string;
  note: string;
  createdAt: Date;
  updatedAt: Date;
}

// announcements — a teacher's notice on the students' dashboards
export interface Announcement {
  id: string;
  title: string;
  body: string;
  // null = every student.
  courseId: string | null;
  // Shown from then on; null = since it was written.
  startsAt: Date | null;
  expiresAt: Date | null;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// test_cases
export interface TestCase {
  id: string;
  // Who saved it last (PATCH / PUT); null since before that was kept.
  updatedById: string | null;
  taskId: string;
  input: string;
  expectedOutput: string;
  isSample: boolean;
  order: number;
  timeLimitMs: number;
  memoryLimitMb: number;
  // C, Java, Python tasks (shared/taskFiles.js): in the program's folder when it starts,
  // and what it must leave there.
  files: TaskFile[];
  expectedFiles: TaskFile[];
}

// solutions
export interface Solution {
  id: string;
  // Who saved it last (PATCH / PUT); null since before that was kept.
  updatedById: string | null;
  taskId: string;
  language: Language;
  code: string;
  // The last 検証 of this solution (lib/solutionCheck.ts).
  checkedKey: string | null;
  checkedPassed: number | null;
  checkedTotal: number | null;
}

// audit_logs (操作履歴, lib/auditLog.ts)
export interface AuditLog {
  id: string;
  at: Date;
  actorId: string | null;
  actorLabel: string;
  action: string;
  // Not a foreign key: the exam may be gone.
  examId: string | null;
  examTitle: string | null;
  subject: string | null;
  detail: string;
}

// activity_logs (操作の記録, lib/activityLog.ts)
export type ActivityEventType = 'COPY' | 'CUT' | 'PAGE_COPY' | 'PASTE_INTERNAL' | 'PASTE_EXTERNAL' | 'LEAVE' | 'RUN';
export interface ActivityEvent {
  /** ISO time on the server's clock. For LEAVE, when the student left. */
  at: string;
  type: ActivityEventType;
  /** Characters copied / pasted. */
  chars?: number;
  /** LEAVE only: how long the page was left. */
  seconds?: number;
  /** RUN only: the verdict shown. */
  status?: SubmissionStatus;
}
export interface ActivityLog {
  id: string;
  studentId: string;
  examId: string;
  taskId: string;
  attemptId: string | null;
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
  droppedEvents: number;
  events: ActivityEvent[];
  createdAt: Date;
  updatedAt: Date;
}

// submissions
export interface Submission {
  id: string;
  examId: string;
  taskId: string;
  studentId: string;
  language: Language;
  code: string;
  results: unknown;
  overallStatus: SubmissionStatus;
  score: number;
  submittedAt: Date;
  keystrokeCount: number;
  pasteCount: number;
  pastedCharCount: number;
  timeSpentSeconds: number;
  attemptId: string | null;
  // When the settings it was graded with were read: older than the task's
  // gradingChangedAt = needs regrading (lib/regrade.ts).
  gradedAt: Date;
}

// practice_submissions
export interface PracticeSubmission {
  id: string;
  taskId: string;
  studentId: string;
  language: Language;
  code: string;
  results: unknown;
  overallStatus: SubmissionStatus;
  score: number;
  submittedAt: Date;
  // When the settings it was judged with were read; null on older rows.
  gradedAt: Date | null;
  // A regrade's verdict beside the original one (lib/regrade.ts).
  regradedStatus: SubmissionStatus | null;
  regradedScore: number | null;
  regradedResults: unknown;
  regradedAt: Date | null;
  // Generated: the regraded values, else the original ones.
  currentStatus: SubmissionStatus;
  currentScore: number;
}

