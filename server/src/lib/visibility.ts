import { sql } from './db.ts';

// Course scoping for the student-facing routes (exams and practice sets): a
// course-bound exam is visible only to the course's enrolled students; one
// with no course is visible to every student.

export async function enrolledCourseIds(userId: string): Promise<Set<string>> {
  const rows = await sql<{ courseId: string }[]>`SELECT "courseId" FROM enrollments WHERE "userId" = ${userId}`;
  return new Set(rows.map((r) => r.courseId));
}

export function examVisible(courseId: string | null, enrolled: Set<string>): boolean {
  return courseId === null || enrolled.has(courseId);
}

// Visibility of one exam for one student (a single-exam convenience).
export async function examVisibleTo(courseId: string | null, userId: string): Promise<boolean> {
  return courseId === null || (await enrolledCourseIds(userId)).has(courseId);
}
