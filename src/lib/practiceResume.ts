// 続きから: the practice task the student last opened, per browser and
// account (localStorage), for the dashboard's link back to it.

export interface PracticeResume {
  examId: string;
  examTitle: string;
  taskId: string;
  taskTitle: string;
  openedAt: string;
}

const PREFIX = 'wasm-exam-practice-last:';

export function practiceResumeKey(userId: string): string {
  return PREFIX + userId;
}

export function parsePracticeResume(raw: string | null): PracticeResume | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<PracticeResume>;
    if (
      typeof v.examId === 'string' &&
      typeof v.taskId === 'string' &&
      typeof v.examTitle === 'string' &&
      typeof v.taskTitle === 'string' &&
      typeof v.openedAt === 'string'
    ) {
      return v as PracticeResume;
    }
  } catch {
    /* corrupt entry */
  }
  return null;
}

export function readPracticeResume(userId: string): PracticeResume | null {
  try {
    return parsePracticeResume(localStorage.getItem(practiceResumeKey(userId)));
  } catch {
    return null;
  }
}

export function writePracticeResume(userId: string, value: Omit<PracticeResume, 'openedAt'>, now = new Date()): void {
  try {
    localStorage.setItem(practiceResumeKey(userId), JSON.stringify({ ...value, openedAt: now.toISOString() }));
  } catch {
    /* storage unavailable: no 続きから */
  }
}
