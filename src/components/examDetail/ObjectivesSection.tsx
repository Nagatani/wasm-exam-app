import { useEffect, useState } from 'react';
import { putExamObjectives } from '../../api/exams';
import { ApiError } from '../../api/client';
import { Section } from '../layout/Section';
import { HelpPopover } from '../HelpPopover';
import { LEARNING_UNITS } from '../../lib/learningUnits';
import { moveItem } from '../../lib/reorder';
import type { ExamDetail } from '../../types/exam';
import { ErrorText } from '../ErrorText';

interface Draft {
  key: string;
  id?: string;
  unit: string;
  description: string;
}

let nextKey = 1;

const HELP_TEXT =
  '問題を作る前に、この試験・演習で何を身につけさせたいか（学習のねらい）を書いておく欄です。各問題がどのねらいに対応するかは問題の編集画面で選びます。生徒には表示されません。';

/**
 * The 問題 tab's 学習のねらい: the list (with how many tasks serve each),
 * an inline editor saved as a whole (PUT /api/exams/:examId/objectives), and
 * the entry to ねらいから問題枠を作る. `onDirtyChange` feeds the page's
 * unsaved-edit guard.
 */
export function ObjectivesSection({
  exam,
  readOnly,
  onSaved,
  onDirtyChange,
  onOpenScaffold,
}: {
  exam: Pick<ExamDetail, 'id' | 'objectives' | 'tasks'>;
  readOnly: boolean;
  onSaved: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onOpenScaffold: () => void;
}) {
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editing = drafts !== null;
  const original = JSON.stringify(exam.objectives.map(({ id, unit, description }) => ({ id, unit, description })));
  const dirty =
    editing && JSON.stringify(drafts.map(({ id, unit, description }) => ({ id, unit, description }))) !== original;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const taskCount = (objectiveId: string) => exam.tasks.filter((t) => t.objectiveId === objectiveId).length;

  function startEditing() {
    setError(null);
    setDrafts(exam.objectives.map((o) => ({ key: o.id, id: o.id, unit: o.unit, description: o.description })));
  }

  const update = (key: string, patch: Partial<Draft>) =>
    setDrafts((prev) => prev && prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  async function save() {
    if (!drafts) return;
    if (drafts.some((d) => d.description.trim() === '')) {
      setError('空のねらいがあります。入力するか削除してください。');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await putExamObjectives(
        exam.id,
        drafts.map(({ id, unit, description }) => ({ id, unit: unit.trim(), description: description.trim() })),
      );
      await onSaved();
      setDrafts(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ねらいの保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  }

  const actions = readOnly ? undefined : editing ? null : (
    <>
      {exam.objectives.length > 0 && (
        <button type="button" className="btn" onClick={startEditing}>
          ねらいを編集
        </button>
      )}
      <button type="button" className="btn btn--accent" onClick={onOpenScaffold}>
        ねらいから問題枠を作る
      </button>
    </>
  );

  return (
    <Section
      title={
        <span className="flex items-center">
          学習のねらい
          <HelpPopover label="学習のねらいについて" text={HELP_TEXT} />
        </span>
      }
      meta={exam.objectives.length > 0 ? `${exam.objectives.length}件` : undefined}
      actions={actions ?? undefined}
    >
      {editing ? (
        <div className="card space-y-3">
          <datalist id="objective-unit-options">
            {LEARNING_UNITS.map((u) => (
              <option key={u.id} value={u.name} />
            ))}
          </datalist>
          {drafts.length === 0 && <p className="text-sm text-muted">ねらいはありません。</p>}
          <ol className="space-y-3 p-0">
            {drafts.map((d, i) => (
              <li key={d.key} className="flex flex-wrap items-start gap-2">
                <span className="pt-1 text-sm font-bold tabular-nums">{i + 1}.</span>
                <div>
                  <label className="sr-only" htmlFor={`objective-unit-${d.key}`}>
                    ねらい{i + 1} の単元
                  </label>
                  <input
                    id={`objective-unit-${d.key}`}
                    list="objective-unit-options"
                    className="input input--sm w-32"
                    placeholder="単元"
                    maxLength={40}
                    value={d.unit}
                    onChange={(e) => update(d.key, { unit: e.target.value })}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <label className="sr-only" htmlFor={`objective-desc-${d.key}`}>
                    ねらい{i + 1}
                  </label>
                  <textarea
                    id={`objective-desc-${d.key}`}
                    rows={2}
                    maxLength={500}
                    className="input w-full"
                    value={d.description}
                    onChange={(e) => update(d.key, { description: e.target.value })}
                  />
                  {d.id && taskCount(d.id) > 0 && (
                    <p className="text-xs text-muted">対応する問題: {taskCount(d.id)}問</p>
                  )}
                </div>
                <span className="flex flex-col">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`ねらい${i + 1}を上に移動`}
                    disabled={i === 0}
                    onClick={() => setDrafts((prev) => prev && moveItem(prev, i, i - 1))}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`ねらい${i + 1}を下に移動`}
                    disabled={i === drafts.length - 1}
                    onClick={() => setDrafts((prev) => prev && moveItem(prev, i, i + 1))}
                  >
                    ▼
                  </button>
                </span>
                <button
                  type="button"
                  className="btn btn--sm btn--quiet"
                  onClick={() => setDrafts((prev) => prev && prev.filter((x) => x.key !== d.key))}
                  title={d.id && taskCount(d.id) > 0 ? '対応する問題は「ねらいなし」になります' : undefined}
                >
                  削除
                </button>
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="btn btn--sm"
            disabled={drafts.length >= 30}
            onClick={() =>
              setDrafts((prev) => prev && [...prev, { key: `new-${nextKey++}`, unit: '', description: '' }])
            }
          >
            + ねらいを追加
          </button>
          <ErrorText className="text-sm">{error}</ErrorText>
          <div className="flex justify-end gap-2 border-t pt-3">
            <button
              type="button"
              className="btn btn--sunken font-normal"
              disabled={saving}
              onClick={() => {
                setDrafts(null);
                setError(null);
              }}
            >
              キャンセル
            </button>
            <button type="button" className="btn btn--primary" disabled={!dirty || saving} onClick={() => void save()}>
              {saving ? '保存中...' : 'ねらいを保存'}
            </button>
          </div>
        </div>
      ) : exam.objectives.length === 0 ? (
        <p className="text-sm text-muted">
          まだねらいがありません。
          {!readOnly && '「ねらいから問題枠を作る」で、ねらいとそれに対応する空の問題をまとめて作れます。'}
        </p>
      ) : (
        <ol className="card card--flush card--divided p-0">
          {exam.objectives.map((o, i) => {
            const n = taskCount(o.id);
            return (
              <li key={o.id} className="list-row">
                <span className="list-row__main">
                  <span className="list-row__title">
                    {i + 1}. {o.description}
                  </span>
                  {o.unit && <span className="list-row__meta">単元: {o.unit}</span>}
                </span>
                <span className="list-row__badges">
                  {n > 0 ? (
                    <span className="badge badge--neutral">問題 {n}問</span>
                  ) : (
                    <span className="badge badge--warning">対応する問題なし</span>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}
