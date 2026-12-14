import { z } from '../lib/schema.ts';
import { sql, updateById } from '../lib/db.ts';
import type { Course } from '../lib/dbTypes.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { createRouter } from '../lib/http.ts';

export const coursesRouter = createRouter();

coursesRouter.use(requireAuth, requireRole('TEACHER'));

const courseInputSchema = z.object({
  name: z.string().min(1, 'クラス名は必須です。'),
  term: z.string().nullable().optional(),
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
  const parsed = courseInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }
  const [course] = await sql<Course[]>`
    INSERT INTO courses (name, term, "createdById")
    VALUES (${parsed.data.name}, ${parsed.data.term ?? null}, ${req.user!.id})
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
           u."initialPassword", u."mustChangePassword"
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
  const parsed = courseInputSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }
  const course = await updateById<Course>(sql, 'courses', req.params.courseId, parsed.data);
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
  studentNumbers: z.array(z.string().trim().min(1)).min(1).max(1000),
});

coursesRouter.post('/:courseId/enrollments', async (req, res) => {
  const [course] = await sql<{ id: string }[]>`SELECT id FROM courses WHERE id = ${req.params.courseId}`;
  if (!course) {
    res.status(404).json({ error: 'クラスが見つかりません。' });
    return;
  }
  const parsed = enrollSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'invalid_request' });
    return;
  }

  const wanted = [...new Set(parsed.data.studentNumbers.map((s) => s.trim()))];
  const users = await sql<{ id: string; studentNumber: string }[]>`
    SELECT id, "studentNumber" FROM users WHERE "studentNumber" IN ${sql(wanted)} AND role = 'STUDENT'`;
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
  });
});

coursesRouter.delete('/:courseId/enrollments/:userId', async (req, res) => {
  await sql`DELETE FROM enrollments WHERE "courseId" = ${req.params.courseId} AND "userId" = ${req.params.userId}`;
  res.status(204).end();
});
