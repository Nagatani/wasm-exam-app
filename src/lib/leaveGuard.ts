// Asking before unsaved edits are thrown away: one dialog for the whole app
// (components/LeaveConfirmDialog.tsx), and the page the browser's back
// button must not leave without asking (lib/router.tsx).

export interface DiscardQuestion {
  title: string;
  message: string;
  confirmLabel: string;
}

const LEAVE: DiscardQuestion = {
  title: '保存していない変更があります',
  message: 'このまま移動すると、保存していない変更は失われます。移動しますか？',
  confirmLabel: '破棄して移動',
};

let pending: { question: DiscardQuestion; resolve: (discard: boolean) => void } | null = null;
const listeners = new Set<() => void>();

function setPending(next: typeof pending) {
  pending = next;
  for (const listener of listeners) listener();
}

/** Opens the dialog; true when the person gives the edits up. */
export function confirmDiscard(question: DiscardQuestion = LEAVE): Promise<boolean> {
  // A second question replaces the first, which counts as "stay".
  pending?.resolve(false);
  return new Promise((resolve) => setPending({ question, resolve }));
}

export function answerDiscard(discard: boolean): void {
  const answered = pending;
  setPending(null);
  answered?.resolve(discard);
}

export function currentDiscardQuestion(): DiscardQuestion | null {
  return pending?.question ?? null;
}

export function subscribeDiscardQuestion(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const backGuards = new Set<object>();

/** While registered, the browser's back / forward asks before leaving the page. */
export function guardBack(): () => void {
  const guard = {};
  backGuards.add(guard);
  return () => backGuards.delete(guard);
}

export function isBackGuarded(): boolean {
  return backGuards.size > 0;
}
