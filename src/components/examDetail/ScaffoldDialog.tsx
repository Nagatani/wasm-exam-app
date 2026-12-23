import { useId, useRef, useState } from 'react';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { scaffoldExam } from '../../api/exams';
import { ApiError } from '../../api/client';
import { NumberInput } from '../NumberInput';
import { LANGUAGE_LABEL } from '../../lib/language';
import { LEARNING_UNITS, findLearningUnit, scaffoldTasks } from '../../lib/learningUnits';
import { SCAFFOLD_TODO_MARK } from '../../../shared/scaffold.js';
import type { ExamMode, Language } from '../../types/exam';
import { ErrorText } from '../ErrorText';

const OTHER_UNIT = '__other__';
const MAX_ROWS = 30;
const MAX_TASKS = 50;

interface Row {
  key: number;
  // A LEARNING_UNITS name, or OTHER_UNIT with `customUnit`.
  unitChoice: string;
  customUnit: string;
  description: string;
  taskCount: number;
  pointsPerTask: number;
}

let nextKey = 1;

function newRow(unitChoice: string = LEARNING_UNITS[0]!.name, pointsPerTask = 10): Row {
  return { key: nextKey++, unitChoice, customUnit: '', description: '', taskCount: 1, pointsPerTask };
}

function rowUnit(row: Row): string {
  return row.unitChoice === OTHER_UNIT ? row.customUnit.trim() : row.unitChoice;
}

/**
 * ねらいから問題枠を作る: the teacher lists 学習のねらい (a 単元 + what to
 * learn) and how many tasks each gets; this appends them to the exam with
 * placeholder tasks (src/lib/learningUnits.ts) in the exam's default language.
 */
export function ScaffoldDialog({
  examId,
  mode,
  language,
  onClose,
  onCreated,
}: {
  examId: string;
  mode: ExamMode;
  language: Language;
  onClose: () => void;
  onCreated: (result: { objectiveCount: number; taskCount: number }) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstFieldRef = useRef<HTMLSelectElement>(null);
  const titleId = useId();
  const [rows, setRows] = useState<Row[]>(() => [newRow(undefined, mode === 'PRACTICE' ? 10 : 20)]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (!creating) onClose();
  };
  useDialogFocus(true, dialogRef, close, firstFieldRef);

  const update = (key: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const totalTasks = rows.reduce((n, r) => n + r.taskCount, 0);
  const totalPoints = rows.reduce((n, r) => n + r.taskCount * r.pointsPerTask, 0);
  const missing = rows.some((r) => r.description.trim() === '' || (r.unitChoice === OTHER_UNIT && !rowUnit(r)));
  const tooMany = totalTasks > MAX_TASKS;

  async function handleCreate() {
    if (missing || tooMany || creating) return;
    setCreating(true);
    setError(null);
    try {
      const plan = scaffoldTasks(
        rows.map((r) => ({
          unit: rowUnit(r),
          description: r.description,
          taskCount: r.taskCount,
          pointsPerTask: r.pointsPerTask,
        })),
        language,
      );
      const result = await scaffoldExam(examId, plan);
      onCreated(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '問題枠の作成に失敗しました。');
      setCreating(false);
    }
  }

  return (
    <div className="dialog-backdrop">
      <button
        type="button"
        tabIndex={-1}
        aria-label="閉じる"
        onClick={close}
        className="absolute inset-0 bg-scrim"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="card relative flex max-h-[90vh] w-full max-w-3xl flex-col shadow-xl"
      >
        <h2 id={titleId} className="mb-1 text-lg font-bold">
          ねらいから問題枠を作る
        </h2>
        <p className="mb-3 text-sm text-muted">
          学ばせたいこと（ねらい）を先に決め、ねらいごとに空の問題を作ります。問題は既定の解答言語（
          {LANGUAGE_LABEL[language]}）で作られ、問題文の「{SCAFFOLD_TODO_MARK}」を書き換えて仕上げます。
        </p>

        <ol className="min-h-0 flex-1 space-y-3 overflow-y-auto p-0">
          {rows.map((row, i) => {
            const unit = row.unitChoice === OTHER_UNIT ? undefined : findLearningUnit(row.unitChoice);
            const prefix = `scaffold-${row.key}`;
            return (
              <li key={row.key} className="well space-y-2 p-3" aria-label={`ねらい${i + 1}`}>
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="field-label field-label--sm" htmlFor={`${prefix}-unit`}>
                      ねらい{i + 1} の単元
                    </label>
                    <select
                      id={`${prefix}-unit`}
                      ref={i === 0 ? firstFieldRef : undefined}
                      className="input input--sm"
                      value={row.unitChoice}
                      onChange={(e) => update(row.key, { unitChoice: e.target.value })}
                    >
                      {LEARNING_UNITS.map((u) => (
                        <option key={u.id} value={u.name}>
                          {u.name}
                        </option>
                      ))}
                      <option value={OTHER_UNIT}>その他（入力する）</option>
                    </select>
                  </div>
                  {row.unitChoice === OTHER_UNIT && (
                    <div>
                      <label className="field-label field-label--sm" htmlFor={`${prefix}-custom`}>
                        単元名
                      </label>
                      <input
                        id={`${prefix}-custom`}
                        className="input input--sm w-40"
                        maxLength={40}
                        value={row.customUnit}
                        onChange={(e) => update(row.key, { customUnit: e.target.value })}
                      />
                    </div>
                  )}
                  <div>
                    <label className="field-label field-label--sm" htmlFor={`${prefix}-count`}>
                      問題数
                    </label>
                    <NumberInput
                      id={`${prefix}-count`}
                      integer
                      min={0}
                      max={10}
                      className="input input--sm w-20"
                      value={row.taskCount}
                      onValueChange={(taskCount) => update(row.key, { taskCount })}
                    />
                  </div>
                  <div>
                    <label className="field-label field-label--sm" htmlFor={`${prefix}-points`}>
                      1問の配点
                    </label>
                    <NumberInput
                      id={`${prefix}-points`}
                      integer
                      min={0}
                      max={10000}
                      className="input input--sm w-20"
                      value={row.pointsPerTask}
                      onValueChange={(pointsPerTask) => update(row.key, { pointsPerTask })}
                    />
                  </div>
                  {rows.length > 1 && (
                    <button
                      type="button"
                      className="btn btn--sm btn--quiet ml-auto"
                      onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                    >
                      削除
                    </button>
                  )}
                </div>
                <div>
                  <label className="field-label field-label--sm" htmlFor={`${prefix}-desc`}>
                    ねらい（この問題で何ができるようになってほしいか）
                  </label>
                  <textarea
                    id={`${prefix}-desc`}
                    rows={2}
                    maxLength={500}
                    className="input w-full"
                    placeholder="例: 境界の値を意識して条件を書ける"
                    value={row.description}
                    onChange={(e) => update(row.key, { description: e.target.value })}
                  />
                </div>
                {unit && (
                  <div className="flex flex-wrap items-center gap-1 text-xs">
                    <span className="text-muted">例から選ぶ:</span>
                    {unit.objectives.map((o) => (
                      <button
                        key={o}
                        type="button"
                        className="btn btn--xs btn--outline font-normal"
                        onClick={() => update(row.key, { description: o })}
                      >
                        {o}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ol>

        <div className="mt-3">
          <button
            type="button"
            className="btn btn--sm"
            disabled={rows.length >= MAX_ROWS}
            onClick={() =>
              setRows((prev) => [...prev, newRow(prev[prev.length - 1]?.unitChoice, prev[prev.length - 1]?.pointsPerTask)])
            }
          >
            + ねらいを追加
          </button>
        </div>

        <ErrorText className="mt-2 text-sm">{error}</ErrorText>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          <span className={`mr-auto text-sm ${tooMany ? 'text-danger' : 'text-muted'}`}>
            ねらい {rows.length} 件・問題 {totalTasks} 問・合計 {totalPoints} 点
            {tooMany && `（一度に作れるのは${MAX_TASKS}問までです）`}
          </span>
          <button type="button" className="btn btn--sunken font-normal" onClick={close} disabled={creating}>
            キャンセル
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void handleCreate()}
            disabled={missing || tooMany || creating}
            title={missing ? 'すべてのねらいを入力してください' : undefined}
          >
            {creating ? '作成中...' : '作成する'}
          </button>
        </div>
      </div>
    </div>
  );
}
