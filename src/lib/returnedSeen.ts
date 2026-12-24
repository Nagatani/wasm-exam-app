// 返却あり: which returned results (scores, comments, 講評) the student has
// already looked at, per browser. Compared with the server's `returnedAt`,
// so no clock of this device is involved.
const key = (userId: string) => `returned-seen:${userId}`;

export type ReturnedSeen = Record<string, string>;

export function readReturnedSeen(userId: string): ReturnedSeen {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(userId)) ?? '{}');
    return value && typeof value === 'object' ? (value as ReturnedSeen) : {};
  } catch {
    return {};
  }
}

export function markReturnedSeen(userId: string, examId: string, returnedAt: string): void {
  try {
    localStorage.setItem(key(userId), JSON.stringify({ ...readReturnedSeen(userId), [examId]: returnedAt }));
  } catch {
    // Storage full or blocked: the mark just stays.
  }
}

export function hasNewReturn(exam: { id: string; returnedAt: string | null }, seen: ReturnedSeen): boolean {
  return exam.returnedAt !== null && !(Date.parse(seen[exam.id] ?? '') >= Date.parse(exam.returnedAt));
}
