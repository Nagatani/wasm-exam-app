// Where the practice task page's "次の問題へ" buttons lead. Pure, so the
// choice is unit-tested.

interface TaskLike {
  id: string;
  order: number;
  progress: 'solved' | 'attempted' | 'none';
}

function inOrder<T extends TaskLike>(tasks: T[]): T[] {
  return [...tasks].sort((a, b) => a.order - b.order);
}

/**
 * The task after `currentId` in the set's order, for skipping ahead; null on
 * the last task (or an unknown id).
 */
export function nextTaskInOrder<T extends TaskLike>(tasks: T[], currentId: string): T | null {
  const ordered = inOrder(tasks);
  const index = ordered.findIndex((t) => t.id === currentId);
  if (index === -1) return null;
  return ordered[index + 1] ?? null;
}

/**
 * After an AC: the first unsolved task after `currentId`, else the first
 * unsolved one before it (so finishing the last task still points back at a
 * skipped one); null once every other task is solved.
 */
export function nextUnsolvedTask<T extends TaskLike>(tasks: T[], currentId: string): T | null {
  const ordered = inOrder(tasks);
  const index = ordered.findIndex((t) => t.id === currentId);
  const rotated = index === -1 ? ordered : [...ordered.slice(index + 1), ...ordered.slice(0, index)];
  return rotated.find((t) => t.id !== currentId && t.progress !== 'solved') ?? null;
}
