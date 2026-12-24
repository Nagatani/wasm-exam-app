import { useEffect, useImperativeHandle, useState, type Ref } from 'react';
import { ApiError } from '../../api/client';
import { saveWrongAnswers } from '../../api/tasks';
import type { WrongAnswer } from '../../types/exam';
import { ErrorText } from '../ErrorText';
import { HelpPopover } from '../HelpPopover';
import { codeClass } from './styles';

const MAX = 5;

const keyOf = (list: WrongAnswer[]) => JSON.stringify(list.map(({ note, code }) => [note.trim(), code]));

export interface WrongAnswersHandle {
  save: () => Promise<void>;
}

/**
 * 誤答例: programs with a typical mistake that the test cases should catch,
 * run by 解答例でテストケースを検証 (lib/weakTests.ts). Saved on its own.
 */
export function WrongAnswersEditor({
  ref,
  taskId,
  saved,
  onSaved,
  onDirtyChange,
}: {
  ref?: Ref<WrongAnswersHandle>;
  taskId: string;
  saved: WrongAnswer[];
  onSaved: (list: WrongAnswer[]) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [list, setList] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open] = useState(saved.length > 0);
  // Rows left blank are dropped on saving.
  const filled = list.filter((w) => w.code.trim() !== '' || w.note.trim() !== '');
  const dirty = keyOf(filled) !== keyOf(saved);

  useEffect(() => {
    onDirtyChange(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty]);
  useEffect(() => {
    return () => onDirtyChange(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const { wrongAnswers } = await saveWrongAnswers(taskId, filled, saved);
      setList(wrongAnswers);
      onSaved(wrongAnswers);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '誤答例の保存に失敗しました。');
      throw err;
    } finally {
      setSaving(false);
    }
  }
  useImperativeHandle(ref, () => ({ save }));

  const edit = (i: number, patch: Partial<WrongAnswer>) =>
    setList((prev) => prev.map((w, j) => (j === i ? { ...w, ...patch } : w)));

  return (
    <details className="card page-section" open={open}>
      <summary className="cursor-pointer text-sm font-bold">
        誤答例（任意）
        <span className="badge badge--neutral ml-2">生徒には非公開</span>
        {dirty && <span className="ml-2 text-xs text-warning">● 未保存</span>}
      </summary>
      <p className="mt-2 mb-3 flex items-center text-xs text-muted">
        ありがちな間違いを登録しておくと、「解答例でテストケースを検証」のときに一緒に実行し、不正解になるかを確かめます。
        <HelpPopover text="たとえば、>= を > と書いた解答や、最初の入力だけで計算する解答です。すべてのテストケースで正解になってしまうときは、間違いを見つけるテストケースが足りません。採点には使いません。" />
      </p>
      <ul className="space-y-3">
        {list.map((w, i) => (
          <li key={i} className="well p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <input
                className="input input--sm min-w-0 flex-1"
                aria-label={`誤答例 ${i + 1} の説明`}
                placeholder="どんな間違いか（例：>= を > と書いた）"
                maxLength={200}
                value={w.note}
                onChange={(e) => edit(i, { note: e.target.value })}
              />
              <button type="button" className="btn btn--sm" onClick={() => setList((prev) => prev.filter((_, j) => j !== i))}>
                誤答例 {i + 1} を削除
              </button>
            </div>
            <textarea
              rows={6}
              className={codeClass}
              spellCheck={false}
              aria-label={`誤答例 ${i + 1} のコード`}
              value={w.code}
              onChange={(e) => edit(i, { code: e.target.value })}
            />
          </li>
        ))}
      </ul>
      <ErrorText className="mt-2 text-xs">{error}</ErrorText>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn--sm" disabled={list.length >= MAX} onClick={() => setList((prev) => [...prev, { note: '', code: '' }])}>
          + 誤答例を追加
        </button>
        <button type="button" className="btn btn--sm" disabled={!dirty || saving} onClick={() => void save().catch(() => {})}>
          {saving ? '保存中...' : '誤答例を保存'}
        </button>
      </div>
    </details>
  );
}
