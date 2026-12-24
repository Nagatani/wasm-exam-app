import { z } from '../lib/schema.ts';
import { sql, updateById } from '../lib/db.ts';
import type { Course } from '../lib/dbTypes.ts';
import { normalizeStudentNumber, studentNumberKey } from '../../../shared/studentNumber.js';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { createRouter, HttpError, notFound, parseRequest } from '../lib/http.ts';
import { assertCourseExists } from '../lib/fields.ts';
import { copyExamsToCourse } from '../lib/examCopy.ts';
import { courseGradesCsv, getCourseGrades, getCourseStudentRecord } from '../lib/courseGrades.ts';
import { sendCsv } from '../lib/csv.ts';
import { recordAudit } from '../lib/auditLog.ts';
import { addAssistant, courseAssistants, removeAssistant } from '../lib/assistants.ts';
import { findUserByStudentNumber, studentNumberField } from '../lib/users.ts';

export const coursesRouter = createRouter();

coursesRouter.use(requireAuth, requireRole('TEACHER'));

const courseInputSchema = z.object({
  name: z.string().trim().min(1, 'クラス名は必須です。').max(100, 'クラス名は100文字以内で入力してください。'),
  term: z.string().trim().max(100, '学期は100文字以内で入力してください。').nullable().optional(),
  // 自分のコードを保存 has the task statements, too.
  statementsInExport: z.boolean().optional(),
});

coursesRouter.get('/', async (_req, res) => {
  const courses = await sql`
    SELECT c.id, c.name, c.term, c."createdAt", c."archivedAt",
      (SELECT count(*)::int FROM enrollments e WHERE e."courseId" = c.id) AS "enrollmentCount",
      (SELECT count(*)::int FROM exams x WHERE x."courseId" = c.id) AS "examCount"
    FROM courses c ORDER BY c."createdAt" DESC`;
  res.json({ courses });
});

coursesRouter.post('/', async (req, res) => {
  const input = parseRequest(courseInputSchema, req.body);
  const [course] = await sql<Course[]>`
    INSERT INTO courses (name, term, "createdById", "statementsInExport")
    VALUES (${input.name}, ${input.term ?? null}, ${req.user!.id}, ${input.statementsInExport ?? false})
    RETURNING *`;
  res.status(201).json({ course });
});

// `e` was taken by someone, or has a practice submission.
const hasRecords = sql`(
  EXISTS (SELECT 1 FROM exam_attempts a WHERE a."examId" = e.id)
  OR EXISTS (SELECT 1 FROM practice_submissions p JOIN tasks t ON t.id = p."taskId" WHERE t."examId" = e.id))`;

coursesRouter.get('/:courseId', async (req, res) => {
  const [course] = await sql<Course[]>`SELECT * FROM courses WHERE id = ${req.params.courseId}`;
  if (!course) {
    res.status(404).json({ error: 'クラスが見つかりません。' });
    return;
  }
  // initialPassword is only present until the student changes their password.
  const students = await sql`
    SELECT u.id AS "userId", u."studentNumber", u."displayName", e."createdAt" AS "enrolledAt",
           u."initialPassword", u."mustChangePassword", u."disabledAt"
    FROM enrollments e JOIN users u ON u.id = e."userId"
    WHERE e."courseId" = ${course.id}
    ORDER BY u."studentNumber"`;
  const exams = await sql`
    SELECT e.id, e.title, e.status, e.mode, ${hasRecords} AS "hasRecords"
    FROM exams e WHERE e."courseId" = ${course.id} ORDER BY e."createdAt" DESC, e.id`;
  res.json({
    course: {
      id: course.id,
      name: course.name,
      term: course.term,
      createdAt: course.createdAt,
      archivedAt: course.archivedAt,
      statementsInExport: course.statementsInExport,
      students,
      assistants: await courseAssistants(course.id),
      exams,
    },
  });
});

// 成績一覧: the students × the exams and practice sets (lib/courseGrades.ts).
coursesRouter.get('/:courseId/grades', async (req, res) => {
  res.json(await getCourseGrades(req.params.courseId));
});

coursesRouter.get('/:courseId/grades/csv', async (req, res) => {
  sendCsv(res, courseGradesCsv(await getCourseGrades(req.params.courseId)));
});

coursesRouter.get('/:courseId/students/:studentId/record', async (req, res) => {
  res.json(await getCourseStudentRecord(req.params.courseId, req.params.studentId));
});

coursesRouter.patch('/:courseId', async (req, res) => {
  const input = parseRequest(courseInputSchema.partial(), req.body);
  const course = await updateById<Course>(sql, 'courses', req.params.courseId, input);
  if (!course) throw notFound('クラスが見つかりません。');
  res.json({ course });
});

// アーカイブ: a finished course leaves the lists and figures with its exams, and
// its students no longer see them. Nothing is deleted; it can be undone.
coursesRouter.put('/:courseId/archived', async (req, res) => {
  const { archived } = parseRequest(z.object({ archived: z.boolean() }), req.body);
  const { courseId } = req.params;
  await sql.begin(async (tx) => {
    const [course] = await tx<Course[]>`SELECT * FROM courses WHERE id = ${courseId} FOR UPDATE`;
    if (!course) throw notFound('クラスが見つかりません。');
    if ((course.archivedAt !== null) === archived) return;
    if (archived) {
      const [busy] = await tx`
        SELECT 1 FROM exam_attempts a JOIN exams x ON x.id = a."examId"
        WHERE x."courseId" = ${courseId} AND a.status IN ('IN_PROGRESS', 'GRADING') LIMIT 1`;
      if (busy) {
        throw new HttpError(409, '受験中か採点中の生徒がいるため、まだアーカイブできません。終わってからもう一度お試しください。');
      }
    }
    await tx`UPDATE courses SET "archivedAt" = ${archived ? new Date() : null} WHERE id = ${courseId}`;
    await recordAudit(tx, req.user!, {
      action: 'COURSE_ARCHIVE',
      detail: `「${course.name}」${archived ? 'をアーカイブ' : 'を元に戻す'}`,
    });
  });
  res.status(204).end();
});

// Copies some of this course's exams into another one (lib/examCopy.ts), as
// drafts of the caller.
const copyExamsSchema = z.object({
  targetCourseId: z.string(),
  examIds: z.array(z.string()).min(1, '複製する試験を選んでください。').max(200),
});

coursesRouter.post('/:courseId/copy-exams', async (req, res) => {
  const { targetCourseId, examIds } = parseRequest(copyExamsSchema, req.body);
  await assertCourseExists(targetCourseId);
  res.status(201).json({ copied: await copyExamsToCourse(req.params.courseId, targetCourseId, examIds, req.user!.id) });
});

coursesRouter.delete('/:courseId', async (req, res) => {
  // Enrollments cascade; exams keep existing but lose their course scoping
  // (ON DELETE SET NULL), which means "visible to every student" — so a
  // published one refuses the deletion.
  await sql.begin(async (tx) => {
    const [course] = await tx<Course[]>`SELECT * FROM courses WHERE id = ${req.params.courseId} FOR UPDATE`;
    if (!course) throw notFound('クラスが見つかりません。');
    // Locked, so none is published between this check and the deletion.
    const exams = await tx<{ status: string; hasRecords: boolean }[]>`
      SELECT e.status, ${hasRecords} AS "hasRecords" FROM exams e WHERE e."courseId" = ${course.id} FOR UPDATE`;
    const published = exams.filter((e) => e.status === 'PUBLISHED').length;
    if (published > 0) {
      throw new HttpError(
        409,
        `公開中の試験・演習が ${published} 件あるため、クラスを削除できません（削除すると全生徒に公開されてしまいます）。先に非公開にするか、終わったクラスならアーカイブしてください。`,
      );
    }
    // Without the course its results would list every student, and the 成績一覧 would be gone.
    const used = exams.filter((e) => e.hasRecords).length;
    if (used > 0) {
      throw new HttpError(
        409,
        `受験や提出の記録がある試験・演習が ${used} 件あるため、クラスを削除できません（成績の対象の生徒が分からなくなります）。終わったクラスはアーカイブしてください。`,
      );
    }
    await tx`DELETE FROM courses WHERE id = ${course.id}`;
    await recordAudit(tx, req.user!, { action: 'COURSE_DELETED', detail: `「${course.name}」` });
  });
  res.status(204).end();
});

// Bulk-add students by 学籍番号 (the roster CSV import feeds this). Reports
// which numbers were added / already enrolled / not a known student account.
const enrollSchema = z.object({
  studentNumbers: z.array(z.string().transform(normalizeStudentNumber)).min(1).max(1000),
});

coursesRouter.post('/:courseId/enrollments', async (req, res) => {
  const [course] = await sql<{ id: string }[]>`SELECT id FROM courses WHERE id = ${req.params.courseId}`;
  if (!course) {
    res.status(404).json({ error: 'クラスが見つかりません。' });
    return;
  }
  const input = parseRequest(enrollSchema, req.body);

  // By key; the values are the numbers as typed.
  const wanted = new Map(input.studentNumbers.map((n) => [studentNumberKey(n), n]));
  const users = await sql<{ id: string; studentNumber: string; disabledAt: Date | null }[]>`
    SELECT id, "studentNumber", "disabledAt" FROM users WHERE lower("studentNumber") IN ${sql([...wanted.keys()])} AND role = 'STUDENT'`;
  const byNumber = new Map(users.map((u) => [studentNumberKey(u.studentNumber), u.id]));

  const existing = users.length
    ? await sql<{ userId: string }[]>`
        SELECT "userId" FROM enrollments WHERE "courseId" = ${course.id} AND "userId" IN ${sql(users.map((u) => u.id))}`
    : [];
  const alreadyIds = new Set(existing.map((e) => e.userId));

  const notFound: string[] = [];
  const alreadyEnrolled: string[] = [];
  const toCreate: { courseId: string; userId: string }[] = [];
  for (const [key, number] of wanted) {
    const id = byNumber.get(key);
    if (!id) {
      notFound.push(number);
    } else if (alreadyIds.has(id)) {
      alreadyEnrolled.push(number);
    } else {
      toCreate.push({ courseId: course.id, userId: id });
    }
  }

  if (toCreate.length > 0) {
    await sql`INSERT INTO enrollments ${sql(toCreate)} ON CONFLICT DO NOTHING`;
  }

  res.status(201).json({
    added: toCreate.length,
    alreadyEnrolled,
    notFound,
    disabled: users.filter((u) => u.disabledAt).map((u) => u.studentNumber),
  });
});

coursesRouter.delete('/:courseId/enrollments/:userId', async (req, res) => {
  const { courseId, userId } = req.params;
  await sql.begin(async (tx) => {
    const removed = await tx`DELETE FROM enrollments WHERE "courseId" = ${courseId} AND "userId" = ${userId}`;
    if (removed.count === 0) return;
    const [course] = await tx<Course[]>`SELECT * FROM courses WHERE id = ${courseId}`;
    await recordAudit(tx, req.user!, { action: 'COURSE_UNENROLL', userId, detail: `「${course?.name ?? ''}」` });
  });
  res.status(204).end();
});

// TA (lib/assistants.ts): may see the course's progress, nothing else.
coursesRouter.post('/:courseId/assistants', async (req, res) => {
  const { studentNumber } = parseRequest(z.object({ studentNumber: studentNumberField }), req.body);
  const user = await findUserByStudentNumber(studentNumber);
  if (!user) throw notFound('その学籍番号のアカウントが見つかりません。');
  await addAssistant(req.user!, req.params.courseId, user);
  res.status(201).json({ assistants: await courseAssistants(req.params.courseId) });
});

coursesRouter.delete('/:courseId/assistants/:userId', async (req, res) => {
  await removeAssistant(req.user!, req.params.courseId, req.params.userId);
  res.status(204).end();
});
