// What this page last knew the server's draft of each task to be. Sent with
// every save, so that a draft written by another tab or computer meanwhile is
// never silently replaced. Pure, so it is unit-tested without the page.

// A save started while leaving a task, across pages: opening the task again
// waits for it, or it would show (and then save again) the draft from before.
const leaving = new Map<string, Promise<unknown>>();

export function leavingSave(taskId: string, save: Promise<unknown>): void {
  leaving.set(taskId, save);
  const done = () => {
    if (leaving.get(taskId) === save) leaving.delete(taskId);
  };
  save.then(done, done);
}

/** Resolves once no save of `taskId` is on its way, however it ended. */
export async function leavingSaveDone(taskId: string): Promise<void> {
  await leaving.get(taskId)?.catch(() => {});
}

export class DraftBases {
  private bases = new Map<string, string | null>();
  // Sent, but no answer seen: the server may or may not have it.
  private unanswered = new Map<string, Set<string>>();

  /** The task was loaded, or the student chose: `code` is on the server (null = no draft yet). */
  set(taskId: string, code: string | null): void {
    this.bases.set(taskId, code);
    this.unanswered.delete(taskId);
  }

  /** What to expect on the server; read when a save starts, not when it is queued. */
  get(taskId: string): string | null {
    return this.bases.get(taskId) ?? null;
  }

  sending(taskId: string, code: string): void {
    const sent = this.unanswered.get(taskId) ?? new Set();
    this.unanswered.set(taskId, sent.add(code));
  }

  /**
   * The server holds something else. True when that is a save of this very
   * page whose answer got lost: it becomes the new base and the save can be
   * repeated. False when somebody else wrote it.
   */
  isOwn(taskId: string, serverCode: string): boolean {
    if (!this.unanswered.get(taskId)?.has(serverCode)) return false;
    this.set(taskId, serverCode);
    return true;
  }
}
