import { sql } from './db.ts';

// Course scoping for the student-facing routes (exams and practice sets): a
// course-bound exam is visible only to the course's enrolled students; one
// with no course is visible to every student. An archived course's are visible
// to none.

export async function enrolledCourseIds(userId: string): Promise<Set<string>> {
  const rows = await sql<{ courseId: string }[]>`
    SELECT e."courseId" FROM enrollments e JOIN courses c ON c.id = e."courseId"
    WHERE e."userId" = ${userId} AND c."archivedAt" IS NULL`;
  return new Set(rows.map((r) => r.courseId));
}

export function examVisible(courseId: string | null, enrolled: Set<string>): boolean {
  return courseId === null || enrolled.has(courseId);
}

// Visibility of one exam for one student (a single-exam convenience).
export async function examVisibleTo(courseId: string | null, userId: string): Promise<boolean> {
  return courseId === null || (await enrolledCourseIds(userId)).has(courseId);
}
