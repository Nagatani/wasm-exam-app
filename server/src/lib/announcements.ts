import { sql } from './db.ts';

// The お知らせ a student sees on their dashboard: to every student or to a
// course they're enrolled in, between startsAt and expiresAt, newest first.
export async function studentAnnouncements(userId: string) {
  // `createdAt` is when the student could first see it.
  return sql<{ id: string; title: string; body: string; courseName: string | null; createdAt: Date }[]>`
    SELECT a.id, a.title, a.body, c.name AS "courseName",
           greatest(a."createdAt", a."startsAt") AS "createdAt"
    FROM announcements a LEFT JOIN courses c ON c.id = a."courseId"
    WHERE (a."startsAt" IS NULL OR a."startsAt" <= now())
      AND (a."expiresAt" IS NULL OR a."expiresAt" > now())
      AND c."archivedAt" IS NULL
      AND (a."courseId" IS NULL OR EXISTS (
        SELECT 1 FROM enrollments e WHERE e."courseId" = a."courseId" AND e."userId" = ${userId}))
    ORDER BY greatest(a."createdAt", a."startsAt") DESC
    LIMIT 50`;
}
