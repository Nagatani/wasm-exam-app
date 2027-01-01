import { useState } from 'react';
import { FILE_LANGUAGES } from '../../../shared/taskFiles.js';
import { bulkDeleteTestCases, bulkSetSample } from '../../api/tasks';
import type { TestCaseList } from '../../hooks/useTestCaseList';
import type { TaskDetail } from '../../types/exam';
import { TestCaseRow } from '../TestCaseRow';
import { TestCaseSelectionBar } from './TestCaseSelectionBar';

/** The test cases of TaskEditorPage: the selection bar and one TestCaseRow each. */
export function TestCaseRows({
  task,
  list,
  readOnly,
  showLimits,
}: {
  task: TaskDetail;
  list: TestCaseList;
  readOnly: boolean;
  showLimits: boolean;
}) {
  const [tcDragIndex, setTcDragIndex] = useState<number | null>(null);
  return (
    <>
    {task.testCases.length > 0 && !readOnly && (
      <TestCaseSelectionBar
        total={task.testCases.length}
        selected={list.selectedIds.size}
        busy={list.changing}
        onSelectAll={(all) => list.selectOnly(all ? task.testCases.map((tc) => tc.id) : [])}
        onSetSample={(isSample) => void list.changeSelected((id, ids) => bulkSetSample(id, ids, isSample))}
        onDelete={() => void list.changeSelected(bulkDeleteTestCases)}
      />
    )}

    {list.rows.length > 0 && (
    <div className="card card--flush card--divided">
      {list.rows.map(({ tc, isNew, initialInput }, i) => (
        <div
          key={list.rowKeys.get(tc.id) ?? tc.id}
          data-case-row
          onDragOver={(e) => {
            if (!isNew && tcDragIndex !== null) e.preventDefault();
          }}
          onDrop={(e) => {
            if (tcDragIndex === null) return;
            e.preventDefault();
            void list.reorder(tcDragIndex, i);
            setTcDragIndex(null);
          }}
          className={tcDragIndex === i ? 'opacity-50' : ''}
        >
          <TestCaseRow
            ref={(handle) => {
              if (handle) list.refs.current.set(tc.id, handle);
              else list.refs.current.delete(tc.id);
            }}
            testCase={tc}
            onCreate={isNew ? (values) => list.create(tc.id, values) : undefined}
            initialInput={initialInput}
            onUpdated={list.update}
            onDeleted={list.remove}
            onDuplicate={isNew ? undefined : list.duplicate}
            onDirtyChange={(dirty) => list.setDirty(tc.id, dirty)}
            showLimits={showLimits}
            allowFiles={FILE_LANGUAGES.includes(task.language)}
            label={`テストケース ${i + 1}`}
            defaultCollapsed={list.foldedIds.has(tc.id)}
            focusOnMount={tc.id === list.addedId && !initialInput}
            leading={isNew ? undefined : (
              <>
              <input
                type="checkbox"
                aria-label={`テストケース ${i + 1} を選択`}
                checked={list.selectedIds.has(tc.id)}
                onChange={(e) => list.toggleSelected(tc.id, e.target.checked)}
              />
              <span
                aria-hidden="true"
                // Only the handle: dragging text selected in a field
                // must not move the row.
                draggable={!readOnly}
                onDragStart={(e) => {
                  const row = e.currentTarget.closest('[data-case-row]');
                  if (row) e.dataTransfer.setDragImage(row, 0, 0);
                  setTcDragIndex(i);
                }}
                onDragEnd={() => setTcDragIndex(null)}
                className="cursor-grab select-none text-xs text-muted active:cursor-grabbing"
                title="ドラッグして並び替え"
              >
                ⠿
              </span>
              </>
            )}
            reorder={isNew ? undefined : (
              <span className="flex shrink-0 items-center gap-1 text-xs text-muted">
                <button
                  type="button"
                  onClick={() => list.reorder(i, i - 1)}
                  disabled={i === 0}
                  aria-label={`テストケース ${i + 1} を上に移動`}
                  className="icon-btn"
                >
                  ▲
                </button>
                <button
                  type="button"
                  onClick={() => list.reorder(i, i + 1)}
                  disabled={i === task.testCases.length - 1}
                  aria-label={`テストケース ${i + 1} を下に移動`}
                  className="icon-btn"
                >
                  ▼
                </button>
              </span>
            )}
          />
        </div>
      ))}
    </div>
    )}
    </>
  );
}
