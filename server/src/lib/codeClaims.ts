import { recordAudit, type Actor } from './auditLog.ts';
import { sql, isUniqueViolation } from './db.ts';
import type { ClaimStatus, CodeClaim, Exam, ExamAttempt, Submission } from './dbTypes.ts';
import { editableExamIds, type ExamAccessUser } from './examAccess.ts';
import { gradeCodeOnJudge } from './grading.ts';
import { HttpError, notFound } from './http.ts';
import type { JudgeVerdict } from './judge.ts';
import { isJudgeConfigured, JudgeRejectedError } from './judgeClient.ts';
import { publishedExam } from './studentExams.ts';
import { taskWithTestCases } from './taskQueries.ts';
import { examVisibleTo } from './visibility.ts';

// 未保存コードの申告: the connection was down when an attempt ended, so the
// last edits stayed in the student's browser and the older saved draft was
// graded. The student may send that code once per task; it changes nothing by
// itself. Nobody can prove when it was written (the browser's time is the
// device's own clock), so an editor of the exam compares it with what was
// submitted and decides. Only an accepted one is graded, on the judge like
// any other, and takes the submission's place.

// As long as the browser keeps the code (src/lib/localBackup.ts).
const CLAIM_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Whether the student may still claim: not after the answers were out. */
export function claimsOpen(exam: Pick<Exam, 'solutionsReleased'>, attempt: Pick<ExamAttempt, 'submittedAt'>): boolean {
  return !exam.solutionsReleased && attempt.submittedAt !== null && Date.now() - attempt.submittedAt.getTime() < CLAIM_WINDOW_MS;
}

/** What the student sees of the claims on one attempt. */
export function studentClaims(attemptId: string) {
  return sql<{ taskId: string; status: ClaimStatus; reply: string; createdAt: Date }[]>`
    SELECT "taskId", status, reply, "createdAt" FROM code_claims WHERE "attemptId" = ${attemptId}`;
}

export interface ClaimInput {
  attemptId: string;
  taskId: string;
  code: string;
  note: string;
  savedAt: Date;
}

export async function createClaim(examId: string, userId: string, input: ClaimInput): Promise<void> {
  const exam = await publishedExam(examId);
  if (!exam || !(await examVisibleTo(exam.courseId, userId))) throw notFound('試験が見つかりません。');
  const [attempt] = await sql<ExamAttempt[]>`
    SELECT * FROM exam_attempts
    WHERE id = ${input.attemptId} AND "examId" = ${examId} AND "studentId" = ${userId}`;
  const [task] = await sql`SELECT 1 FROM tasks WHERE id = ${input.taskId} AND "examId" = ${examId}`;
  if (!attempt || !task) throw notFound('受験または問題が見つかりません。');
  if (attempt.status === 'IN_PROGRESS') {
    throw new HttpError(409, '受験中です。コードは下書きとして保存してください。');
  }
  if (!claimsOpen(exam, attempt)) {
    throw new HttpError(
      409,
      exam.solutionsReleased
        ? '解答例が公開されたため、申告は締め切られました。先生に直接相談してください。'
        : '受験が終わってから24時間を過ぎたため、申告できません。先生に直接相談してください。',
    );
  }
  const [draft] = await sql<{ code: string }[]>`
    SELECT code FROM task_drafts WHERE "attemptId" = ${attempt.id} AND "taskId" = ${input.taskId}`;
  if (draft?.code === input.code) throw new HttpError(409, '提出されたコードと同じ内容です。申告は必要ありません。');
  try {
    await sql`
      INSERT INTO code_claims ("attemptId", "taskId", code, note, "savedAt")
      VALUES (${attempt.id}, ${input.taskId}, ${input.code}, ${input.note}, ${input.savedAt})`;
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, 'この問題は、すでに申告しています。');
    throw err;
  }
}

/** Every claim on an exam, the waiting ones first. */
export async function listClaims(examId: string) {
  const [exam] = await sql`SELECT 1 FROM exams WHERE id = ${examId}`;
  if (!exam) throw notFound('試験が見つかりません。');
  return sql`
    SELECT c.id, c.code, c.note, c."savedAt", c."createdAt", c.status, c.reply, c."decidedAt",
      u.id AS "studentId", u."studentNumber", u."displayName",
      t.id AS "taskId", t.title AS "taskTitle", t."order" AS "taskOrder", t.points,
      a."attemptNumber", a.status AS "attemptStatus", a."submittedAt" AS "endedAt",
      (SELECT max(n."attemptNumber") FROM exam_attempts n
        WHERE n."examId" = a."examId" AND n."studentId" = a."studentId" AND n.status = 'SUBMITTED') AS "gradedAttempt",
      d."updatedAt" AS "lastSavedAt",
      CASE WHEN c.status = 'ACCEPTED' THEN c.original->>'code' ELSE COALESCE(s.code, d.code) END AS "submittedCode",
      CASE WHEN c.status = 'ACCEPTED' THEN (c.original->>'score')::int ELSE s.score END AS "submittedScore",
      CASE WHEN c.status = 'ACCEPTED' THEN s.score END AS "acceptedScore"
    FROM code_claims c
    JOIN exam_attempts a ON a.id = c."attemptId"
    JOIN users u ON u.id = a."studentId"
    JOIN tasks t ON t.id = c."taskId"
    LEFT JOIN task_drafts d ON d."attemptId" = a.id AND d."taskId" = t.id
    LEFT JOIN submissions s ON s."attemptId" = a.id AND s."taskId" = t.id
    WHERE a."examId" = ${examId}
    ORDER BY c.status <> 'PENDING', c."createdAt", c.id`;
}

/** The exams `user` may edit that have claims waiting, for the dashboard. */
export async function pendingClaims(user: ExamAccessUser): Promise<{ id: string; title: string; count: number }[]> {
  const rows = await sql<{ id: string; title: string; count: number }[]>`
    SELECT e.id, e.title, count(*)::int AS count
    FROM code_claims c JOIN exam_attempts a ON a.id = c."attemptId" JOIN exams e ON e.id = a."examId"
    WHERE c.status = 'PENDING' GROUP BY e.id ORDER BY min(c."createdAt")`;
  if (rows.length === 0) return rows;
  const editable = await editableExamIds(user);
  return editable ? rows.filter((r) => editable.has(r.id)) : rows;
}

type ClaimWithAttempt = CodeClaim & { studentId: string };

async function findClaim(examId: string, claimId: string): Promise<ClaimWithAttempt> {
  const [claim] = await sql<ClaimWithAttempt[]>`
    SELECT c.*, a."studentId" FROM code_claims c JOIN exam_attempts a ON a.id = c."attemptId"
    WHERE c.id = ${claimId} AND a."examId" = ${examId}`;
  if (!claim) throw notFound('申告が見つかりません。');
  return claim;
}

const ALREADY_DECIDED = 'この申告は、すでに処理されています。画面を更新してください。';

export async function rejectClaim(actor: Actor, examId: string, claimId: string, reply: string): Promise<void> {
  const claim = await findClaim(examId, claimId);
  await sql.begin(async (tx) => {
    const { count } = await tx`
      UPDATE code_claims SET status = 'REJECTED', reply = ${reply}, "decidedAt" = now()
      WHERE id = ${claimId} AND status = 'PENDING'`;
    if (count === 0) throw new HttpError(409, ALREADY_DECIDED);
    const [task] = await tx<{ title: string }[]>`SELECT title FROM tasks WHERE id = ${claim.taskId}`;
    await recordAudit(tx, actor, {
      action: 'CODE_CLAIM',
      examId,
      userId: claim.studentId,
      detail: `「${task?.title ?? ''}」不採用`,
    });
  });
}

// A rejected one can still be accepted (a decision made too quickly); an
// accepted one stays: its former submission is in `original`.
export async function acceptClaim(actor: Actor, examId: string, claimId: string, reply: string): Promise<void> {
  const claim = await findClaim(examId, claimId);
  if (claim.status === 'ACCEPTED') throw new HttpError(409, ALREADY_DECIDED);
  if (!isJudgeConfigured()) throw new HttpError(503, '採点環境（judge）が設定されていないため、採用できません。');
  await assertGraded(claim.attemptId);

  const [{ now }] = await sql<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  const task = await taskWithTestCases(sql, claim.taskId);
  if (!task) throw notFound('問題が見つかりません。');
  let verdict: JudgeVerdict;
  try {
    verdict = await gradeCodeOnJudge(task, task.testCases, claim.code);
  } catch (err) {
    if (err instanceof JudgeRejectedError) {
      throw new HttpError(409, '採点環境がこのコードを受け付けませんでした（大きすぎます）。採用できません。');
    }
    console.error(`claim ${claimId}: grading failed:`, err);
    throw new HttpError(503, '採点できませんでした。採点環境の状態を確認して、もう一度お試しください。申告はそのまま残っています。');
  }

  await sql.begin(async (tx) => {
    // The attempt first, like every other writer of its score.
    const [attempt] = await tx<ExamAttempt[]>`
      SELECT * FROM exam_attempts WHERE id = ${claim.attemptId} AND status = 'SUBMITTED' FOR UPDATE`;
    if (!attempt) throw new HttpError(409, 'この受験の状態が変わりました。画面を更新してください。');
    const [old] = await tx<Submission[]>`
      SELECT * FROM submissions WHERE "attemptId" = ${attempt.id} AND "taskId" = ${task.id} FOR UPDATE`;
    const original = old && { code: old.code, overallStatus: old.overallStatus, score: old.score };
    const { count } = await tx`
      UPDATE code_claims
      SET status = 'ACCEPTED', reply = ${reply}, "decidedAt" = now(), original = ${(original ?? null) as never}
      WHERE id = ${claimId} AND status <> 'ACCEPTED'`;
    if (count === 0) throw new HttpError(409, ALREADY_DECIDED);
    const graded = {
      language: task.language,
      code: claim.code,
      results: verdict.results as never,
      overallStatus: verdict.overallStatus,
      score: verdict.score,
      gradedAt: now,
    };
    if (old) {
      await tx`UPDATE submissions SET ${tx(graded)} WHERE id = ${old.id}`;
    } else {
      const row = {
        ...graded,
        examId,
        taskId: task.id,
        studentId: attempt.studentId,
        attemptId: attempt.id,
        submittedAt: attempt.submittedAt!,
      };
      await tx`INSERT INTO submissions ${tx(row)}`;
    }
    await tx`
      UPDATE exam_attempts
      SET score = (SELECT COALESCE(sum(score), 0)::int FROM submissions WHERE "attemptId" = ${attempt.id})
      WHERE id = ${attempt.id}`;
    const before = original ? `${original.overallStatus} ${original.score}点` : '未提出';
    await recordAudit(tx, actor, {
      action: 'CODE_CLAIM',
      examId,
      userId: attempt.studentId,
      detail: `「${task.title}」採用（${attempt.attemptNumber}回目）：${before} → ${verdict.overallStatus} ${verdict.score}点`,
    });
  });
}

async function assertGraded(attemptId: string): Promise<void> {
  const [attempt] = await sql<ExamAttempt[]>`SELECT * FROM exam_attempts WHERE id = ${attemptId}`;
  if (attempt?.status !== 'SUBMITTED') {
    throw new HttpError(409, 'この受験はまだ採点中です。採点が終わってから、もう一度お試しください。');
  }
}
