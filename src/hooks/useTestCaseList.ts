import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ApiError } from '../api/client';
import { bulkCreateTestCases, createTestCase, getTask, updateTestCase } from '../api/tasks';
import type { CaseMode } from '../components/taskEditor/CaseModeChoice';
import type { TestCaseDuplicatePayload, TestCaseRowHandle } from '../components/TestCaseRow';
import { JAVA_MEMORY_LIMIT_MB, JAVA_TIME_LIMIT_MS } from '../../judge/runner/shared/limits.js';
import type { BulkTestCase } from '../lib/bulkTestCases';
import { changedOrders, moveItem } from '../lib/reorder';
import type { TaskDetail, TestCase } from '../types/exam';

const COLLAPSE_TEST_CASES_ABOVE = 5;

export type TestCaseList = ReturnType<typeof useTestCaseList>;

/**
 * TaskEditorPage's test cases as a list: the rows not saved yet, the order,
 * the selection and 一括追加. A row's own fields are TestCaseRow's.
 */
export function useTestCaseList(task: TaskDetail | null, setTask: Dispatch<SetStateAction<TaskDetail | null>>) {
  // Test cases added on this page and not saved yet, shown after the others.
  const [newCases, setNewCases] = useState<{ blank: TestCase; initialInput?: string }[]>([]);
  // The React key of a row created here (its `new:` id), so that saving it
  // keeps the row: folded state, focus and text typed meanwhile.
  const [rowKeys, setRowKeys] = useState<ReadonlyMap<string, string>>(new Map());
  const newCaseSeqRef = useRef(0);
  const createChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const reorderingRef = useRef(false);
  // A task loaded with many test cases shows those folded to one line each;
  // cases added afterwards open expanded, one added by hand with the focus.
  const [foldedCaseIds, setFoldedCaseIds] = useState<ReadonlySet<string>>(new Set());
  const [addedCaseId, setAddedCaseId] = useState<string | null>(null);
  const [selectedCaseIds, setSelectedCaseIds] = useState<ReadonlySet<string>>(new Set());
  const [bulkEditing, setBulkEditing] = useState(false);
  const [testCaseListError, setTestCaseListError] = useState<string | null>(null);
  const [dirtyTestCaseIds, setDirtyTestCaseIds] = useState<Set<string>>(new Set());
  const testCaseRefs = useRef<Map<string, TestCaseRowHandle>>(new Map());
  const [showBulk, setShowBulk] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkInsertSnippet, setBulkInsertSnippet] = useState<{ seq: number; text: string } | null>(
    null,
  );
  const newCaseIds = newCases.map((c) => c.blank.id);

  const loaded = useCallback((loadedTask: TaskDetail) => {
    if (loadedTask.testCases.length > COLLAPSE_TEST_CASES_ABOVE) {
      setFoldedCaseIds(new Set(loadedTask.testCases.map((tc) => tc.id)));
    }
  }, []);

  function handleTestCaseDirtyChange(id: string, dirty: boolean) {
    setDirtyTestCaseIds((prev) => {
      if (dirty === prev.has(id)) return prev;
      const next = new Set(prev);
      if (dirty) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  // A row on this page only, until its first save: an added case that is still
  // empty would otherwise be graded with (and could never be passed).
  function addNewCase(initialInput?: string) {
    if (!task) return;
    newCaseSeqRef.current += 1;
    const id = `new:${newCaseSeqRef.current}`;
    const blank: TestCase = {
      id,
      taskId: task.id,
      input: '',
      expectedOutput: '',
      isSample: false,
      order: task.testCases.length,
      timeLimitMs: JAVA_TIME_LIMIT_MS.default,
      memoryLimitMb: JAVA_MEMORY_LIMIT_MB.default,
    };
    setNewCases((prev) => [...prev, { blank, initialInput }]);
    setAddedCaseId(id);
  }

  // One after the other: each goes after the last one on the server, so
  // 「すべて保存」 keeps the order of the rows.
  function createNewCase(newId: string, values: TestCaseDuplicatePayload): Promise<TestCase> {
    const created = createChainRef.current.then(async () => {
      const { testCase } = await createTestCase(task!.id, values);
      // The same row from here on, with whatever was typed meanwhile.
      setRowKeys((prev) => new Map(prev).set(testCase.id, newId));
      setNewCases((prev) => prev.filter((c) => c.blank.id !== newId));
      handleTestCaseDirtyChange(newId, false);
      setTask((prev) => (prev ? { ...prev, testCases: [...prev.testCases, testCase] } : prev));
      return testCase;
    });
    createChainRef.current = created.catch(() => {});
    return created;
  }

  // The list as the server has it after a change of several at once.
  function adoptTestCases(testCases: TaskDetail['testCases']) {
    setTask((prev) => (prev ? { ...prev, testCases } : prev));
  }

  async function changeSelected(change: (taskId: string, ids: string[]) => Promise<{ testCases: TaskDetail['testCases'] }>) {
    if (!task || bulkEditing) return;
    setBulkEditing(true);
    setTestCaseListError(null);
    try {
      const { testCases } = await change(task.id, [...selectedCaseIds]);
      adoptTestCases(testCases);
      setSelectedCaseIds(new Set());
    } catch (err) {
      setTestCaseListError(err instanceof ApiError ? err.message : '選択したテストケースを変更できませんでした。');
    } finally {
      setBulkEditing(false);
    }
  }

  function toggleSelected(id: string, selected: boolean) {
    setSelectedCaseIds((prev) => {
      const next = new Set(prev);
      if (selected) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  // Drag-and-drop / ▲▼ reordering for the test case list — same pattern as
  // ExamDetailPage's task reordering (see reorder.ts): update on-screen
  // order immediately, persist only the rows that actually moved, and
  // reload from the server if any of those PATCHes fail.
  async function reorderTestCases(from: number, to: number) {
    // One reorder at a time: a second one computed from the not-yet-saved
    // order could interleave its PATCHes with the first's.
    if (!task || reorderingRef.current) return;
    const reordered = moveItem(task.testCases, from, to);
    if (reordered === task.testCases) return;
    reorderingRef.current = true;
    setTask((prev) => (prev ? { ...prev, testCases: reordered.map((tc, i) => ({ ...tc, order: i })) } : prev));
    setTestCaseListError(null);
    try {
      await Promise.all(
        changedOrders(reordered).map(({ item, order }) => updateTestCase(item.id, { order })),
      );
    } catch (err) {
      setTestCaseListError(
        err instanceof ApiError ? err.message : '並び替えの保存に失敗しました。',
      );
      // Re-read only the test case list: a full reload would throw away
      // unsaved edits in the basic-info form.
      try {
        const { task: fresh } = await getTask(task.id);
        setTask((prev) => (prev ? { ...prev, testCases: fresh.testCases } : prev));
      } catch {
        // The error above already tells the teacher to check the order.
      }
    } finally {
      reorderingRef.current = false;
    }
  }

  async function handleDuplicateTestCase(payload: TestCaseDuplicatePayload) {
    if (!task) return;
    const { testCase } = await createTestCase(task.id, {
      input: payload.input,
      expectedOutput: payload.expectedOutput,
      isSample: payload.isSample,
      order: task.testCases.length,
      timeLimitMs: payload.timeLimitMs,
      memoryLimitMb: payload.memoryLimitMb,
    });
    setAddedCaseId(testCase.id);
    setTask((prev) => (prev ? { ...prev, testCases: [...prev.testCases, testCase] } : prev));
  }

  async function importCases(cases: BulkTestCase[], mode: CaseMode, onReplaced: () => void) {
    if (!task) return;
    if (cases.length === 0) {
      setBulkError('テストケースを読み取れませんでした。書式を確認してください。');
      return;
    }
    setBulkBusy(true);
    setBulkError(null);
    try {
      const { testCases } = await bulkCreateTestCases(task.id, cases, mode === 'replace');
      if (mode === 'replace') {
        onReplaced();
        setSelectedCaseIds(new Set());
      }
      setTask((prev) => (prev ? { ...prev, testCases } : prev));
      setShowBulk(false);
    } catch (err) {
      setBulkError(err instanceof ApiError ? err.message : '一括追加に失敗しました。');
    } finally {
      setBulkBusy(false);
    }
  }

  function removeCase(id: string) {
    toggleSelected(id, false);
    handleTestCaseDirtyChange(id, false);
    // One that was never saved exists on this page only.
    setNewCases((prev) => prev.filter((c) => c.blank.id !== id));
    setTask((prev) =>
      prev?.testCases.some((t) => t.id === id)
        ? {
            ...prev,
            // Renumbered like the server does.
            testCases: prev.testCases.filter((t) => t.id !== id).map((t, order) => ({ ...t, order })),
          }
        : prev,
    );
  }

  function updateCase(updated: TestCase) {
    setTask((prev) =>
      prev ? { ...prev, testCases: prev.testCases.map((t) => (t.id === updated.id ? updated : t)) } : prev,
    );
  }

  /** Opens 一括追加 with `text` put in. */
  function insertIntoBulk(text: string) {
    setShowBulk(true);
    setBulkInsertSnippet((prev) => ({ seq: (prev?.seq ?? 0) + 1, text }));
  }

  const caseRows = [
    ...(task?.testCases ?? []).map((tc) => ({ tc, isNew: false, initialInput: undefined })),
    ...newCases.map((c) => ({ tc: c.blank, isNew: true, initialInput: c.initialInput })),
  ];

  return {
    rows: caseRows,
    refs: testCaseRefs,
    newCaseIds,
    dirtyIds: dirtyTestCaseIds,
    rowKeys,
    foldedIds: foldedCaseIds,
    addedId: addedCaseId,
    selectedIds: selectedCaseIds,
    changing: bulkEditing,
    error: testCaseListError,
    bulk: { open: showBulk, busy: bulkBusy, error: bulkError, snippet: bulkInsertSnippet },
    setBulkOpen: setShowBulk,
    loaded,
    add: addNewCase,
    create: createNewCase,
    update: updateCase,
    remove: removeCase,
    duplicate: handleDuplicateTestCase,
    reorder: reorderTestCases,
    setDirty: handleTestCaseDirtyChange,
    toggleSelected,
    selectOnly: (ids: string[]) => setSelectedCaseIds(new Set(ids)),
    changeSelected,
    importCases,
    insertIntoBulk,
  };
}
