import { apiDownload, apiFetch, LONG_TIMEOUT_MS } from './client';
import type { AssistantView, AssistedCourse, CourseDetail, CourseGrades, CourseStudentRecord, CourseSummary, EnrollResult } from '../types/course';

export function listCourses() {
  return apiFetch<{ courses: CourseSummary[] }>('/api/courses');
}

export function createCourse(input: { name: string; term?: string | null; statementsInExport?: boolean }) {
  return apiFetch<{ course: { id: string } }>('/api/courses', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateCourse(courseId: string, input: { name: string; term: string | null; statementsInExport?: boolean }) {
  return apiFetch<{ course: { id: string } }>(`/api/courses/${courseId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function getCourse(courseId: string) {
  return apiFetch<{ course: CourseDetail }>(`/api/courses/${courseId}`);
}

export function getCourseGrades(courseId: string) {
  return apiFetch<CourseGrades>(`/api/courses/${courseId}/grades`);
}

export function downloadCourseGradesCsv(courseId: string): Promise<void> {
  return apiDownload(`/api/courses/${courseId}/grades/csv`, `course-grades-${courseId}.csv`, 'CSVのダウンロードに失敗しました。');
}

export function getCourseStudentRecord(courseId: string, studentId: string) {
  return apiFetch<CourseStudentRecord>(`/api/courses/${courseId}/students/${studentId}/record`);
}

export function setCourseArchived(courseId: string, archived: boolean) {
  return apiFetch<void>(`/api/courses/${courseId}/archived`, { method: 'PUT', body: JSON.stringify({ archived }) });
}

export function copyCourseExams(courseId: string, targetCourseId: string, examIds: string[]) {
  return apiFetch<{ copied: number }>(`/api/courses/${courseId}/copy-exams`, {
    method: 'POST',
    timeoutMs: LONG_TIMEOUT_MS,
    body: JSON.stringify({ targetCourseId, examIds }),
  });
}

export function deleteCourse(courseId: string) {
  return apiFetch<void>(`/api/courses/${courseId}`, { method: 'DELETE' });
}

// Bulk-add students by 学籍番号 (roster CSV import feeds this).
export function enrollStudents(courseId: string, studentNumbers: string[]) {
  return apiFetch<EnrollResult>(`/api/courses/${courseId}/enrollments`, {
    method: 'POST',
    body: JSON.stringify({ studentNumbers }),
  });
}

export function unenrollStudent(courseId: string, userId: string) {
  return apiFetch<void>(`/api/courses/${courseId}/enrollments/${userId}`, { method: 'DELETE' });
}

export function addCourseAssistant(courseId: string, studentNumber: string) {
  return apiFetch<{ assistants: CourseDetail['assistants'] }>(`/api/courses/${courseId}/assistants`, {
    method: 'POST',
    body: JSON.stringify({ studentNumber }),
  });
}

export function removeCourseAssistant(courseId: string, userId: string) {
  return apiFetch<void>(`/api/courses/${courseId}/assistants/${userId}`, { method: 'DELETE' });
}

// What a TA sees of the courses they assist.
export function listAssistedCourses() {
  return apiFetch<{ courses: AssistedCourse[] }>('/api/student/assist/courses');
}

export function getAssistantView(examId: string) {
  return apiFetch<{ view: AssistantView }>(`/api/student/assist/exams/${examId}`);
}
