// The task the student last had open in an attempt, so 受験に戻る on the review
// page returns there. Per tab (sessionStorage), nothing graded.

const PREFIX = 'wasm-exam-last-task:';

export function writeLastTask(attemptId: string, taskId: string): void {
  try {
    sessionStorage.setItem(PREFIX + attemptId, taskId);
  } catch {
    // Storage unavailable: 受験に戻る opens the first task instead.
  }
}

export function readLastTask(attemptId: string): string | null {
  try {
    return sessionStorage.getItem(PREFIX + attemptId);
  } catch {
    return null;
  }
}
