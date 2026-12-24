// Direct database access for test assertions and setup: `count('exams')`,
// `one('users', { studentNumber: 's001' })`. A `where` object is a list of
// column = value conditions (null → IS NULL); anything else is plain SQL via
// `sql`.
import { sql } from '../../src/lib/db.ts';
import type {
  AttemptDevice,
  Announcement,
  AuditLog,
  CodeClaim,
  Course,
  CourseAssistant,
  Enrollment,
  Exam,
  ExamAttempt,
  ExamAttemptGrant,
  ExamLateAccess,
  ExamNoticeRow,
  ExamEditor,
  ExamObjective,
  ExamTimeExtension,
  PasswordResetRequest,
  PracticeFeedback,
  PracticeNote,
  ActivityLog,
  PracticeSubmission,
  RecoveryCode,
  Session,
  Solution,
  Submission,
  SubmissionFeedback,
  Task,
  TaskDraft,
  TestCase,
  User,
  WrongAnswer,
} from '../../src/lib/dbTypes.ts';
import { examTasks, withChildren } from '../../src/lib/taskQueries.ts';

export { sql };

interface Tables {
  users: User;
  recovery_codes: RecoveryCode;
  password_reset_requests: PasswordResetRequest;
  courses: Course;
  enrollments: Enrollment;
  wrong_answers: WrongAnswer;
  course_assistants: CourseAssistant;
  exam_time_extensions: ExamTimeExtension;
  exam_editors: ExamEditor;
  exam_objectives: ExamObjective;
  exam_attempt_grants: ExamAttemptGrant;
  exam_late_access: ExamLateAccess;
  exam_notices: ExamNoticeRow;
  sessions: Session;
  exams: Exam;
  exam_attempts: ExamAttempt;
  task_drafts: TaskDraft;
  tasks: Task;
  test_cases: TestCase;
  solutions: Solution;
  submissions: Submission;
  practice_submissions: PracticeSubmission;
  practice_notes: PracticeNote;
  practice_feedback: PracticeFeedback;
  activity_logs: ActivityLog;
  attempt_devices: AttemptDevice;
  submission_feedback: SubmissionFeedback;
  announcements: Announcement;
  audit_logs: AuditLog;
  code_claims: CodeClaim;
}
type Table = keyof Tables;
type Where<T extends Table> = Partial<Tables[T]>;

function whereClause(where: Record<string, unknown>) {
  return Object.entries(where).reduce(
    (clause, [column, value], i) =>
      sql`${clause} ${i === 0 ? sql`WHERE` : sql`AND`} ${sql(column)} ${value === null ? sql`IS NULL` : sql`= ${value as never}`}`,
    sql``,
  );
}

export async function count<T extends Table>(table: T, where: Where<T> = {}): Promise<number> {
  const [row] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM ${sql(table)} ${whereClause(where)}`;
  return row!.n;
}

// Every matching row; `orderBy` is a column, ascending.
export async function all<T extends Table>(table: T, where: Where<T> = {}, orderBy?: keyof Tables[T] & string) {
  return sql<Tables[T][]>`
    SELECT * FROM ${sql(table)} ${whereClause(where)} ${orderBy ? sql`ORDER BY ${sql(orderBy)}` : sql``}`;
}

// The first matching row; throws when there is none.
export async function one<T extends Table>(table: T, where: Where<T> = {}, orderBy?: keyof Tables[T] & string) {
  const [row] = await all(table, where, orderBy);
  if (!row) throw new Error(`no ${table} row matching ${JSON.stringify(where)}`);
  return row;
}

export async function update<T extends Table>(table: T, where: Where<T>, values: Where<T>): Promise<number> {
  const result = await sql`UPDATE ${sql(table)} SET ${sql(values as Record<string, unknown>)} ${whereClause(where)}`;
  return result.count;
}

export async function insert<T extends Table>(table: T, rows: Where<T> | Where<T>[]): Promise<void> {
  await sql`INSERT INTO ${sql(table)} ${sql(rows as Record<string, unknown>[])}`;
}

// An exam with its tasks in order, each with its test cases and solutions.
export async function examWithTasks(examId: string) {
  const exam = await one('exams', { id: examId });
  return { ...exam, tasks: await withChildren(sql, await examTasks(sql, examId)) };
}
