import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import { ApiError } from '../api/client';
import { updateTask } from '../api/tasks';
import { changedFields } from '../lib/changedFields';
import { askEditConflict } from '../lib/editConflict';
import type { Language, TaskDetail } from '../types/exam';
import { useLatestRef } from './useLatestRef';

type TaskFormFields = Pick<
  TaskDetail,
  | 'title'
  | 'points'
  | 'statementMarkdown'
  | 'language'
  | 'starterCode'
  | 'comparisonMode'
  | 'floatTolerance'
  | 'allowPartialCredit'
  | 'tags'
  | 'isPublic'
  | 'aiHintEnabled'
  | 'aiHintMaxStage'
  | 'explanationMarkdown'
  | 'solutionAfterSolved'
  | 'objectiveId'
>;

// The subset of task fields the main form's "保存" persists — used to detect
// unsaved edits (test cases and the reference solution save independently via
// their own buttons, so they're deliberately excluded here).
function taskFormKey(t: TaskDetail): string {
  return JSON.stringify({
    title: t.title,
    points: t.points,
    statementMarkdown: t.statementMarkdown,
    language: t.language,
    starterCode: t.starterCode ?? '',
    comparisonMode: t.comparisonMode,
    floatTolerance: t.floatTolerance,
    allowPartialCredit: t.allowPartialCredit,
    tags: t.tags,
    isPublic: t.isPublic,
    aiHintEnabled: t.aiHintEnabled,
    aiHintMaxStage: t.aiHintMaxStage,
    explanationMarkdown: t.explanationMarkdown,
    solutionAfterSolved: t.solutionAfterSolved,
    objectiveId: t.objectiveId,
  });
}

/** TaskEditorPage's 基本情報: what is saved, whether the form differs, and saving it. */
export function useTaskBasicInfo(
  task: TaskDetail | null,
  setTask: Dispatch<SetStateAction<TaskDetail | null>>,
  setError: (message: string | null) => void,
) {
  // The task as last rendered, for code after an await.
  const taskRef = useLatestRef(task);
  // taskFormKey of the task as the server holds it ('' until loaded).
  const [savedSnapshot, setSavedSnapshot] = useState('');
  // The language as saved on the server. The solution editor and its check
  // follow this one, not the form's (possibly unsaved) language: a solution
  // saved under an unsaved language would belong to no task language.
  const [savedLanguage, setSavedLanguage] = useState<Language | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const dirty = task ? taskFormKey(task) !== savedSnapshot : false;

  const loaded = useCallback((loadedTask: TaskDetail) => {
    setSavedSnapshot(taskFormKey(loadedTask));
    setSavedLanguage(loadedTask.language);
  }, []);

  async function save(onSaved: () => void, sent = task, baseline = savedSnapshot): Promise<void> {
    if (!sent) return;
    const sentKey = taskFormKey(sent);
    setSaving(true);
    setError(null);
    try {
      const { task: updated } = await updateTask(
        sent.id,
        changedFields<TaskFormFields>(JSON.parse(baseline), JSON.parse(sentKey)),
      );
      // What the server now holds is what was sent (as it answered it).
      setSavedSnapshot(taskFormKey({ ...sent, ...updated }));
      setSavedLanguage(updated.language);
      onSaved();
      // Edits typed while the save was in flight stay (and stay 未保存);
      // only an untouched form takes the server's answer.
      const current = taskRef.current;
      if (current && taskFormKey(current) === sentKey) {
        setTask((prev) => (prev ? { ...prev, ...updated, testCases: prev.testCases } : prev));
      }
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2000);
    } catch (err) {
      const answer = await askEditConflict(err, JSON.parse(sentKey));
      if (answer) {
        const theirs = answer.current as Partial<TaskDetail>;
        const nextBaseline = taskFormKey({ ...JSON.parse(baseline), ...theirs });
        setSavedSnapshot(nextBaseline);
        if (answer.choice === 'mine') return await save(onSaved, sent, nextBaseline);
        setTask((prev) => (prev ? { ...prev, ...theirs } : prev));
        return await save(onSaved, { ...sent, ...theirs }, nextBaseline);
      }
      setError(err instanceof ApiError ? err.message : '保存に失敗しました。');
      throw err;
    } finally {
      setSaving(false);
    }
  }

  // Only the edited fields, so restoring them on a task changed meanwhile
  // doesn't bring back old values of the others.
  const edits =
    task && dirty
      ? JSON.stringify({ ...changedFields<TaskFormFields>(JSON.parse(savedSnapshot), JSON.parse(taskFormKey(task))), expected: undefined })
      : '{}';

  return { savedSnapshot, savedLanguage, saving, savedFlash, dirty, edits, loaded, save };
}
