import { z } from '../lib/schema.ts';
import { defined, sql, updateById } from '../lib/db.ts';
import type { Announcement } from '../lib/dbTypes.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { createRouter, notFound, parseRequest } from '../lib/http.ts';
import { assertCourseExists } from '../lib/fields.ts';

// お知らせ (teacher side): any teacher may write, edit or delete them, like
// courses. Students read theirs through GET /api/student/announcements
// (lib/announcements.ts).
export const announcementsRouter = createRouter();

announcementsRouter.use(requireAuth, requireRole('TEACHER'));

const announcementSchema = z.object({
  title: z.string().min(1, 'タイトルは必須です。').max(100, 'タイトルは100文字以内で入力してください。'),
  // Omitted on create = empty (no .default(): a PATCH would reset it).
  body: z.string().max(5000, '本文は5000文字以内で入力してください。').optional(),
  // null = every student.
  courseId: z.string().nullable().optional(),
  startsAt: z.coerce.date().nullable().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
});

announcementsRouter.get('/', async (_req, res) => {
  const announcements = await sql<(Announcement & { courseName: string | null; createdByName: string | null })[]>`
    SELECT a.*, c.name AS "courseName", u."displayName" AS "createdByName"
    FROM announcements a
    LEFT JOIN courses c ON c.id = a."courseId"
    LEFT JOIN users u ON u.id = a."createdById"
    ORDER BY a."createdAt" DESC`;
  res.json({ announcements });
});

announcementsRouter.post('/', async (req, res) => {
  const input = parseRequest(announcementSchema, req.body);
  await assertCourseExists(input.courseId);
  const [announcement] = await sql<Announcement[]>`
    INSERT INTO announcements ${sql({
      title: input.title,
      body: input.body ?? '',
      courseId: input.courseId ?? null,
      startsAt: input.startsAt ?? null,
      expiresAt: input.expiresAt ?? null,
      createdById: req.user!.id,
    })}
    RETURNING *`;
  res.status(201).json({ announcement });
});

announcementsRouter.patch('/:id', async (req, res) => {
  const input = parseRequest(announcementSchema.partial(), req.body);
  await assertCourseExists(input.courseId);
  const announcement = await updateById<Announcement>(sql, 'announcements', req.params.id, defined(input));
  if (!announcement) throw notFound('お知らせが見つかりません。');
  res.json({ announcement });
});

announcementsRouter.delete('/:id', async (req, res) => {
  const deleted = await sql`DELETE FROM announcements WHERE id = ${req.params.id}`;
  if (deleted.count === 0) throw notFound('お知らせが見つかりません。');
  res.status(204).end();
});
