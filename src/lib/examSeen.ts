// What this tab already showed the student of an attempt, so a correction or
// a message is pointed out once — also for a task opened before the teacher
// corrected it and only opened again afterwards. Per tab (sessionStorage).

const TASKS_PREFIX = 'wasm-exam-seen-tasks:';
const NOTICES_PREFIX = 'wasm-exam-seen-notices:';

function read(key: string): unknown {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable: it is only pointed out again.
  }
}

/** The statement version last shown of each task, by task id. */
export function readSeenStatements(attemptId: string): Record<string, string> {
  const value = read(TASKS_PREFIX + attemptId);
  return typeof value === 'object' && value !== null ? (value as Record<string, string>) : {};
}

export function writeSeenStatement(attemptId: string, taskId: string, version: string): void {
  write(TASKS_PREFIX + attemptId, { ...readSeenStatements(attemptId), [taskId]: version });
}

/** The messages the student closed. */
export function readClosedNotices(attemptId: string): string[] {
  const value = read(NOTICES_PREFIX + attemptId);
  return Array.isArray(value) ? value.map(String) : [];
}

export function writeClosedNotices(attemptId: string, ids: string[]): void {
  write(NOTICES_PREFIX + attemptId, ids);
}

/** Tasks the student has opened whose statement changed since. */
export function correctedTasks(seen: Record<string, string>, current: Record<string, string>): string[] {
  return Object.keys(current).filter((id) => id in seen && seen[id] !== current[id]);
}
