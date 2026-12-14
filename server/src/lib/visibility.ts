import { prisma } from './prisma.ts';

// Course scoping for the student-facing routes (exams and practice sets): a
// course-bound exam is visible only to the course's enrolled students; one
// with no course is visible to every student.

export async function enrolledCourseIds(userId: string): Promise<Set<string>> {
  const rows = await prisma.enrollment.findMany({
    where: { userId },
    select: { courseId: true },
  });
  return new Set(rows.map((r) => r.courseId));
}

export function examVisible(courseId: string | null, enrolled: Set<string>): boolean {
  return courseId === null || enrolled.has(courseId);
}

// Visibility of one exam for one student (a single-exam convenience).
export async function examVisibleTo(courseId: string | null, userId: string): Promise<boolean> {
  return courseId === null || (await enrolledCourseIds(userId)).has(courseId);
}
