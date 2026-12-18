import { sql } from './db.ts';
import { enrolledCourseIds, examVisible } from './visibility.ts';

// The お知らせ a student sees on their dashboard: to every student or to a
// course they're enrolled in, not past expiresAt, newest first.
export async function studentAnnouncements(userId: string) {
  const enrolled = await enrolledCourseIds(userId);
  const rows = await sql<
    { id: string; title: string; body: string; courseId: string | null; courseName: string | null; createdAt: Date }[]
  >`
    SELECT a.id, a.title, a.body, a."courseId", c.name AS "courseName", a."createdAt"
    FROM announcements a LEFT JOIN courses c ON c.id = a."courseId"
    WHERE a."expiresAt" IS NULL OR a."expiresAt" > now()
    ORDER BY a."createdAt" DESC
    LIMIT 50`;
  // Same rule as an exam's course scoping: null = everyone.
  return rows.filter((a) => examVisible(a.courseId, enrolled)).map(({ courseId: _c, ...a }) => a);
}
