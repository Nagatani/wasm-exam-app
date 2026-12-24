import { useCallback, useEffect, useState } from 'react';
import { getFeedbackComments, type UsedComment } from '../api/exams';

export interface FeedbackDrafts {
  /** Unsaved comment texts by submission id (講評: attempt id). */
  drafts: Record<string, string>;
  /** null = saved, or back to the saved text. */
  setDraft: (submissionId: string, text: string | null) => void;
  /** Comments already written on this task ('' = 講評), to pick from. */
  usedFor: (taskId: string) => string[];
  noteUsed: (taskId: string, comment: string) => void;
  dirty: boolean;
}

/**
 * The comments a teacher is writing, kept by the page rather than by each
 * form: closing a row, filtering it away or opening another attempt unmounts
 * the form and must not lose the text.
 */
export function useFeedbackDrafts(examId: string | undefined, canEdit: boolean): FeedbackDrafts {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [used, setUsed] = useState<UsedComment[]>([]);

  useEffect(() => {
    if (!examId || !canEdit) return;
    let cancelled = false;
    // Only a convenience: without it, comments are typed as before.
    getFeedbackComments(examId)
      .then(({ comments }) => {
        if (!cancelled) setUsed(comments);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [examId, canEdit]);

  const setDraft = useCallback((submissionId: string, text: string | null) => {
    setDrafts((prev) => {
      const { [submissionId]: _old, ...rest } = prev;
      return text === null ? rest : { ...rest, [submissionId]: text };
    });
  }, []);
  const noteUsed = useCallback((taskId: string, comment: string) => {
    setUsed((prev) =>
      prev.some((c) => c.taskId === taskId && c.comment === comment) ? prev : [...prev, { taskId, comment, count: 1 }],
    );
  }, []);

  return {
    drafts,
    setDraft,
    usedFor: (taskId) => used.filter((c) => c.taskId === taskId).map((c) => c.comment),
    noteUsed,
    dirty: Object.keys(drafts).length > 0,
  };
}
