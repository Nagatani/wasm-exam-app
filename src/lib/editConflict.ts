import { ApiError } from '../api/client.ts';

// A save refused because someone else changed the same fields first
// (server/src/lib/editConflict.ts): one dialog for the whole app
// (components/EditConflictDialog.tsx) shows both versions and asks which one
// stays.

export interface ConflictField {
  name: string;
  label: string;
  /** What the server holds now. */
  current: unknown;
}

export interface EditConflict {
  updatedBy: string | null;
  fields: ConflictField[];
  /** This page's values, by field name. */
  mine: Record<string, unknown>;
}

export type ConflictChoice = 'mine' | 'theirs';

interface Question {
  conflict: EditConflict;
  resolve: (choice: ConflictChoice | null) => void;
}

// 「すべて保存」 may run into several: asked one after the other.
let queue: Question[] = [];
const listeners = new Set<() => void>();

function setQueue(next: Question[]) {
  queue = next;
  for (const listener of listeners) listener();
}

/** The conflict a failed save reports, or null for any other failure. */
export function conflictOf(err: unknown, mine: Record<string, unknown>): EditConflict | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const conflict = (err.body as { conflict?: Omit<EditConflict, 'mine'> } | undefined)?.conflict;
  return conflict && conflict.fields.length > 0 ? { ...conflict, mine } : null;
}

/**
 * Asks about a save refused as a conflict: the choice and what the server
 * holds of the fields. Null when it wasn't a conflict, or the answer was to
 * decide later — then the save has simply failed.
 */
export async function askEditConflict(
  err: unknown,
  mine: Record<string, unknown>,
): Promise<{ choice: ConflictChoice; current: Record<string, unknown> } | null> {
  const conflict = conflictOf(err, mine);
  if (!conflict) return null;
  const choice = await new Promise<ConflictChoice | null>((resolve) => setQueue([...queue, { conflict, resolve }]));
  return choice && { choice, current: Object.fromEntries(conflict.fields.map((f) => [f.name, f.current])) };
}

export function answerEditConflict(choice: ConflictChoice | null): void {
  const [answered, ...rest] = queue;
  setQueue(rest);
  answered?.resolve(choice);
}

export const currentEditConflict = (): EditConflict | null => queue[0]?.conflict ?? null;

export function subscribeEditConflict(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
