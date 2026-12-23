import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { answerDiscard, currentDiscardQuestion, subscribeDiscardQuestion } from '../lib/leaveGuard';
import { ConfirmDialog } from './ConfirmDialog';

/** The app's one "discard unsaved edits?" dialog, asked through confirmDiscard(). */
export function LeaveConfirmDialog() {
  const question = useSyncExternalStore(subscribeDiscardQuestion, currentDiscardQuestion);
  if (!question) return null;
  // In <body>, after an open drawer (logout asks from inside it).
  return createPortal(
    <ConfirmDialog
      open
      title={question.title}
      message={question.message}
      confirmLabel={question.confirmLabel}
      cancelLabel="編集を続ける"
      onConfirm={() => answerDiscard(true)}
      onCancel={() => answerDiscard(false)}
    />,
    document.body,
  );
}
