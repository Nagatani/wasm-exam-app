import type { ExamDetail, ExamSettings } from '../types/exam';

// The exam fields the metadata form persists — used to detect unsaved edits.
export function examFormKey(e: ExamSettings): string {
  return JSON.stringify({
    title: e.title,
    description: e.description,
    mode: e.mode,
    timeLimitMinutes: e.timeLimitMinutes,
    maxAttempts: e.maxAttempts,
    opensAt: e.opensAt,
    closesAt: e.closesAt,
    courseId: e.courseId,
    defaultLanguage: e.defaultLanguage,
    status: e.status,
    resultsReleased: e.resultsReleased,
    solutionsReleased: e.solutionsReleased,
    isTrial: e.isTrial,
    editorCompletion: e.editorCompletion,
    practiceDuringExam: e.practiceDuringExam,
    shuffleTasks: e.shuffleTasks,
    dueAt: e.dueAt,
    scoresHeld: e.scoresHeld,
    startCode: e.startCode,
  });
}

/** What the header and the tabs follow, from examFormKey of the saved exam. */
export type SavedExam = Pick<ExamDetail, 'title' | 'mode' | 'status'>;
