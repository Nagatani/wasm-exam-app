import { z } from '../lib/schema.ts';
import { sql, updateById } from '../lib/db.ts';
import type { Course } from '../lib/dbTypes.ts';
import { normalizeStudentNumber } from '../../../shared/studentNumber.js';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { createRouter, parseRequest } from '../lib/http.ts';

export const coursesRouter = createRouter();

coursesRouter.use(requireAuth, requireRole('TEACHER'));

const courseInputSchema = z.object({
  name: z.string().trim().min(1, 'クラス名は必須です。').max(100, 'クラス名は100文字以内で入力してください。'),
  term: z.string().trim().max(100, '学期は100文字以内で入力してください。').nullable().optional(),
});

coursesRouter.get('/', async (_req, res) => {
  const courses = await sql`
    SELECT c.id, c.name, c.term, c."createdAt",
      (SELECT count(*)::int FROM enrollments e WHERE e."courseId" = c.id) AS "enrollmentCount",
      (SELECT count(*)::int FROM exams x WHERE x."courseId" = c.id) AS "examCount"
    FROM courses c ORDER BY c."createdAt" DESC`;
  res.json({ courses });
});

coursesRouter.post('/', async (req, res) => {
  const input = parseRequest(courseInputSchema, req.body);
  const [course] = await sql<Course[]>`
    INSERT INTO courses (name, term, "createdById")
    VALUES (${input.name}, ${input.term ?? null}, ${req.user!.id})
    RETURNING *`;
  res.status(201).json({ course });
});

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
    SELECT id, title, status FROM exams WHERE "courseId" = ${course.id} ORDER BY "createdAt" DESC`;
  res.json({
    course: {
      id: course.id,
      name: course.name,
      term: course.term,
      createdAt: course.createdAt,
      students,
      exams,
    },
  });
});

coursesRouter.patch('/:courseId', async (req, res) => {
  const input = parseRequest(courseInputSchema.partial(), req.body);
  const course = await updateById<Course>(sql, 'courses', req.params.courseId, input);
  if (!course) {
    res.status(404).json({ error: 'クラスが見つかりません。' });
    return;
  }
  res.json({ course });
});

coursesRouter.delete('/:courseId', async (req, res) => {
  // Enrollments cascade; exams keep existing but lose their course scoping
  // (ON DELETE SET NULL), reverting to "visible to every student".
  const deleted = await sql`DELETE FROM courses WHERE id = ${req.params.courseId}`;
  if (deleted.count === 0) {
    res.status(404).json({ error: 'クラスが見つかりません。' });
    return;
  }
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

  const wanted = [...new Set(input.studentNumbers)];
  const users = await sql<{ id: string; studentNumber: string; disabledAt: Date | null }[]>`
    SELECT id, "studentNumber", "disabledAt" FROM users WHERE "studentNumber" IN ${sql(wanted)} AND role = 'STUDENT'`;
  const byNumber = new Map(users.map((u) => [u.studentNumber, u.id]));

  const existing = users.length
    ? await sql<{ userId: string }[]>`
        SELECT "userId" FROM enrollments WHERE "courseId" = ${course.id} AND "userId" IN ${sql(users.map((u) => u.id))}`
    : [];
  const alreadyIds = new Set(existing.map((e) => e.userId));

  const notFound: string[] = [];
  const alreadyEnrolled: string[] = [];
  const toCreate: { courseId: string; userId: string }[] = [];
  for (const number of wanted) {
    const id = byNumber.get(number);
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
  await sql`DELETE FROM enrollments WHERE "courseId" = ${req.params.courseId} AND "userId" = ${req.params.userId}`;
  res.status(204).end();
});
