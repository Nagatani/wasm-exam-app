import type { DeletionImpact } from '../types/exam';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { ReadOnlyContext } from '../components/readOnlyContext';
import { MenuButton } from '../components/MenuButton';
import { MoreIcon } from '../components/layout/icons';
import { ReadOnlyNotice } from '../components/ReadOnlyNotice';
import { NumberInput } from '../components/NumberInput';
import { useNavigate, useParams } from '../lib/routerContext';
import { MarkdownBody } from '../components/MarkdownBody';
import {
  getTask,
  updateTask,
  deleteTask,
  getTaskDeletionImpact,
  createNextTask,
  createTestCase,
  bulkCreateTestCases,
  bulkDeleteTestCases,
  bulkSetSample,
  updateTestCase,
  exportTask,
} from '../api/tasks';
import { getTaskBankTags } from '../api/taskBank';
import { ApiError } from '../api/client';
import type { ComparisonMode, Language, TaskDetail, TestCase } from '../types/exam';
import { JAVA_MEMORY_LIMIT_MB, JAVA_TIME_LIMIT_MS } from '../../judge/runner/shared/limits.js';
import { COMPARISON_MODE_LABEL } from '../lib/compareOutput';
import {
  ALL_LANGUAGES,
  LANGUAGE_LABEL,
  LANGUAGE_TEMPLATE,
  MONACO_LANGUAGE,
  isUntouchedTemplate,
} from '../lib/language';
import type { AiAssistApplyDraft } from '../components/AiAssistPanel';
import { isAiAssistEnabled, onAiAssistSettingsChanged } from '../ai/aiAssistSettings';
import {
  TestCaseRow,
  type TestCaseDuplicatePayload,
  type TestCaseRowHandle,
} from '../components/TestCaseRow';
import { CodeEditor } from '../components/CodeEditor';
import { TopBar } from '../components/layout/TopBar';
import { PageError } from '../components/layout/PageError';
import { PageHeader } from '../components/layout/PageHeader';
import { GuardedLink } from '../components/layout/GuardedLink';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { HelpPopover } from '../components/HelpPopover';
import { PageSkeleton } from '../components/Skeleton';
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { changedFields } from '../lib/changedFields';
import { changedOrders, moveItem } from '../lib/reorder';
import { type BulkTestCase } from '../lib/bulkTestCases';
import { TASK_TEMPLATES, type TaskTemplate } from '../lib/taskTemplates';
import { boundaryCandidates } from '../ai/boundaryInputs';
import { verifyInputsWithSolution } from '../ai/aiAssistVerify';
import { BoundarySuggestDialog } from '../components/taskEditor/BoundarySuggestDialog';
import { WrongAnswersEditor, type WrongAnswersHandle } from '../components/taskEditor/WrongAnswersEditor';
import { BoundaryChecklistPopover } from '../components/taskEditor/BoundaryChecklistPopover';
import { BulkTestCasePanel } from '../components/taskEditor/BulkTestCasePanel';
import { SolutionCheckPanel } from '../components/taskEditor/SolutionCheckPanel';
import { findSolution } from '../components/taskEditor/findSolution';
import { SolutionEditor, type SolutionEditorHandle } from '../components/taskEditor/SolutionEditor';
import { codeClass, inputClass } from '../components/taskEditor/styles';
import { useStatementImages } from '../hooks/useStatementImages';
import { useRegradeJob } from '../hooks/useRegradeJob';
import { RegradeStatus } from '../components/examResults/RegradeStatus';
import { ExplanationFields } from '../components/taskEditor/ExplanationFields';
import { TagInput } from '../components/TagInput';
import { TaskUsageNotice } from '../components/TaskUsageNotice';
import { useSolutionCheck } from '../hooks/useSolutionCheck';
import { CaseModeChoice, type CaseMode } from '../components/taskEditor/CaseModeChoice';
import { TestCaseSelectionBar } from '../components/taskEditor/TestCaseSelectionBar';
import { TaskSiblingNav } from '../components/taskEditor/TaskSiblingNav';
import { RestoreBackupBanner } from '../components/RestoreBackupBanner';
import { useAuth } from '../contexts/useAuth';
import { useCodeBackup } from '../hooks/useCodeBackup';
import { taskEditorBackupKey } from '../lib/localBackup';
import { objectiveLabel } from '../lib/learningUnits';
import { SCAFFOLD_TODO_MARK, countScaffoldTodos } from '../../shared/scaffold.js';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import { useLatestRef } from '../hooks/useLatestRef';
import { deletionMessage } from '../lib/deletionMessage';
import { askEditConflict } from '../lib/editConflict';
import { useOnChange } from '../hooks/useOnChange';
import { ErrorText } from '../components/ErrorText';
import { CrashPanel } from '../components/CrashNotice';
import { ErrorBoundary } from '../components/ErrorBoundary';

// Lazy: AiAssistPanel pulls in @mlc-ai/web-llm (several MB) via ../ai/
// aiAssist — only worth fetching once we already know AI作問サポート is
// enabled for this browser (checked below with the lightweight
// aiAssistSettings.ts, which has no such dependency), not just from opening
// this page.
const AiAssistPanel = lazy(() => import('../components/AiAssistPanel'));


const AI_HINT_ENABLED_HELP_TEXT =
  '演習モードの問題でのみ使える機能です。試験モードの問題では、生徒の解答画面にAIヒントは表示されないため、ここは変更できません（演習として複製した問題で設定してください）。' +
  '\n\n' +
  'この問題を解いている生徒に、段階的なAIヒント機能を提供します。ヒントは生徒のブラウザ内で完結するAIモデル（生徒自身がブラウザでオプトインした場合のみ動作）が生成し、問題文・現在のコード・直近の実行結果をもとに作られます。生徒のコードや解答はこのサーバーやAIモデルの外部には送信されません。' +
  '\n\n注意: AIモデルは指示に完全には従いません。単純な問題では、ヒントが原因や直し方に触れてしまうことがあります（実際に確認済み）。新しい問題はヒント2までの公開が既定です。';

const AI_HINT_MAX_STAGE_HELP_TEXT =
  '生徒に公開するヒントの段階数の上限です。\n\n' +
  'ヒント1（着眼点）: 問題文の条件や入出力例のうち、見落としやすいものを取り上げて問いかけます。AIには生徒のコードを見せないので、答えに触れることはありません。\n' +
  'ヒント2（確かめ方）: 手で追うための具体的な入力と、注目する値を示します。\n' +
  'ヒント3（見直す場所）: コードの中で見直す場所を示します。実際のモデルで確認したところ原因に触れることが多かったため、新しい問題はヒント2までの公開が既定です。\n\n' +
  'ヒント2・3も原因や直し方は書かないよう指示していますが、AIモデルは指示に完全には従いません（ヒント2も約3割は直し方まで述べました）。';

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

const COLLAPSE_TEST_CASES_ABOVE = 5;

// Another task of the exam (前の問題 / 次の問題) starts from nothing: no
// solution, check result or message of the previous one.
export function TaskEditorPage() {
  const { taskId } = useParams<{ taskId: string }>();
  return <TaskEditor key={taskId} />;
}

function TaskEditor() {
  // A coding page: keep the screen from dimming while the student (or
  // teacher) is away from the keyboard — see src/lib/screenWakeLock.ts.
  useScreenWakeLock();
  const { examId, taskId } = useParams<{ examId: string; taskId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [task, setTask] = useState<TaskDetail | null>(null);
  // The task as last rendered, for code after an await (saveBasicInfo).
  const taskRef = useLatestRef(task);
  // The language as saved on the server. The solution editor and its check
  // follow this one, not the form's (possibly unsaved) language: a solution
  // saved under an unsaved language would belong to no task language.
  const [savedLanguage, setSavedLanguage] = useState<Language | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Test cases added on this page and not saved yet, shown after the others.
  const [newCases, setNewCases] = useState<{ blank: TestCase; initialInput?: string }[]>([]);
  // The React key of a row created here (its `new:` id), so that saving it
  // keeps the row: folded state, focus and text typed meanwhile.
  const [rowKeys, setRowKeys] = useState<ReadonlyMap<string, string>>(new Map());
  const newCaseSeqRef = useRef(0);
  const createChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const reorderingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [statementView, setStatementView] = useState<'edit' | 'split' | 'preview'>('edit');
  // The one currently-mounted statement <textarea> (edit or split mode are
  // mutually exclusive with each other and with preview) — used to insert an
  // uploaded image's Markdown at the cursor rather than always at the end.
  // "解答例でテストケースを検証" results — one row per test case, or an error /
  // compile-failure message.
  // Snapshot (taskFormKey) of the last server-persisted state of the main
  // form, so an "unsaved changes" hint can be shown while the current fields
  // differ from it.
  const [savedSnapshot, setSavedSnapshot] = useState('');
  const basicInfoDirty = task ? taskFormKey(task) !== savedSnapshot : false;
  const [showBulk, setShowBulk] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkInsertSnippet, setBulkInsertSnippet] = useState<{ seq: number; text: string } | null>(
    null,
  );
  const [boundaryFeedback, setBoundaryFeedback] = useState<string | null>(null);
  const [regradeCount, setRegradeCount] = useState(0);
  const regrade = useRegradeJob(task?.examId, task?.canEdit ?? false, () => setRegradeCount((n) => n + 1));
  const [regradeConfirmOpen, setRegradeConfirmOpen] = useState(false);
  const [tcDragIndex, setTcDragIndex] = useState<number | null>(null);
  // A task loaded with many test cases shows those folded to one line each;
  // cases added afterwards open expanded, one added by hand with the focus.
  const [foldedCaseIds, setFoldedCaseIds] = useState<ReadonlySet<string>>(new Set());
  const [addedCaseId, setAddedCaseId] = useState<string | null>(null);
  const [selectedCaseIds, setSelectedCaseIds] = useState<ReadonlySet<string>>(new Set());
  const [bulkEditing, setBulkEditing] = useState(false);
  const [testCaseListError, setTestCaseListError] = useState<string | null>(null);
  // This page has three independently-saved sections (basic info / each test
  // case row / the reference solution) — each aggregated here so one banner
  // can show every unsaved section at once instead of leaving the teacher to
  // notice a missed "保存" click on a section they've scrolled away from.
  const [dirtyTestCaseIds, setDirtyTestCaseIds] = useState<Set<string>>(new Set());
  const [solutionDirty, setSolutionDirty] = useState(false);
  const [wrongDirty, setWrongDirty] = useState(false);
  const wrongAnswersRef = useRef<WrongAnswersHandle | null>(null);
  // Inputs 解答例から境界値を提案 offers; null = closed.
  const [boundarySuggestions, setBoundarySuggestions] = useState<string[] | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [saveAllError, setSaveAllError] = useState<string | null>(null);
  const [saveAllFlash, setSaveAllFlash] = useState(false);
  const testCaseRefs = useRef<Map<string, TestCaseRowHandle>>(new Map());
  const solutionEditorRef = useRef<SolutionEditorHandle | null>(null);
  const images = useStatementImages(task, setTask, statementView);
  const newCaseIds = newCases.map((c) => c.blank.id);
  const solutionCheck = useSolutionCheck(task, setTask, newCaseIds, dirtyTestCaseIds, testCaseRefs);
  const saveAllRef = useRef<() => void>(() => {});
  const [bankTags, setBankTags] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletionImpact, setDeletionImpact] = useState<DeletionImpact | 'unknown' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  // Set when an AiAssistPanel draft's solution is applied — overrides the
  // saved solution as SolutionEditor's *editable* starting point (still
  // unsaved until "解答例を保存"). The counter forces SolutionEditor to
  // remount (via its `key`) so a second AI apply is picked up too, not just
  // the first (React wouldn't otherwise re-run useState's initializer).
  const [aiSolutionOverride, setAiSolutionOverride] = useState<string | null>(null);
  const [aiApplyCounter, setAiApplyCounter] = useState(0);
  const [aiAssistEnabled, setAiAssistEnabledState] = useState(isAiAssistEnabled);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [includeTemplateCases, setIncludeTemplateCases] = useState(true);
  const [pendingTemplate, setPendingTemplate] = useState<TaskTemplate | null>(null);
  const [caseMode, setCaseMode] = useState<CaseMode>('replace');
  const [applyingTemplate, setApplyingTemplate] = useState(false);
  const [templateMsg, setTemplateMsg] = useState<string | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);

  useEffect(() => onAiAssistSettingsChanged(() => setAiAssistEnabledState(isAiAssistEnabled())), []);

  // An override is only meant to seed SolutionEditor for the language it was
  // generated for — clear it on a language change so switching away and
  // back doesn't leak a stale AI draft into an unrelated language's editor.
  useOnChange(savedLanguage, () => setAiSolutionOverride(null));

  useEffect(() => {
    getTaskBankTags()
      .then(({ tags }) => setBankTags(tags))
      .catch(() => {
        /* autocomplete suggestions are a nicety, not worth surfacing an error for */
      });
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

  useOnChange(taskId, () => setLoading(true));
  useEffect(() => {
    if (!taskId) return;
    getTask(taskId)
      .then(({ task }) => {
        setSavedSnapshot(taskFormKey(task));
        setSavedLanguage(task.language);
        if (task.testCases.length > COLLAPSE_TEST_CASES_ABOVE) {
          setFoldedCaseIds(new Set(task.testCases.map((tc) => tc.id)));
        }
        setTask(task);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : '問題の取得に失敗しました。'))
      .finally(() => setLoading(false));
  }, [taskId]);

  async function saveBasicInfo(sent = task, baseline = savedSnapshot): Promise<void> {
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
      solutionCheck.recordAfterSave();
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
        if (answer.choice === 'mine') return await saveBasicInfo(sent, nextBaseline);
        setTask((prev) => (prev ? { ...prev, ...theirs } : prev));
        return await saveBasicInfo({ ...sent, ...theirs }, nextBaseline);
      }
      setError(err instanceof ApiError ? err.message : '保存に失敗しました。');
      throw err;
    } finally {
      setSaving(false);
    }
  }

  function handleSave(e: FormEvent) {
    e.preventDefault();
    void saveBasicInfo().catch(() => {});
  }

  /** True when nothing is left unsaved. */
  async function handleSaveAll(): Promise<boolean> {
    if (!task || savingAll) return false;
    const jobs: { label: string; run: () => Promise<unknown> }[] = [];
    if (basicInfoDirty) {
      jobs.push({ label: '基本情報', run: () => saveBasicInfo() });
    }
    [...task.testCases.map((tc) => tc.id), ...newCaseIds].forEach((id, i) => {
      if (!dirtyTestCaseIds.has(id)) return;
      const handle = testCaseRefs.current.get(id);
      if (handle) {
        jobs.push({ label: `テストケース ${i + 1}`, run: () => handle.save() });
      }
    });
    if (solutionDirty && solutionEditorRef.current) {
      const handle = solutionEditorRef.current;
      jobs.push({ label: '解答例コード', run: () => handle.save() });
    }
    if (wrongDirty && wrongAnswersRef.current) {
      const handle = wrongAnswersRef.current;
      jobs.push({ label: '誤答例', run: () => handle.save() });
    }
    if (jobs.length === 0) return true;

    setSavingAll(true);
    setSaveAllError(null);
    try {
      const results = await Promise.allSettled(jobs.map((j) => j.run()));
      const failed = jobs.flatMap((j, idx) => {
        const result = results[idx];
        if (result.status === 'fulfilled') return [];
        return [result.reason instanceof ApiError ? `${j.label}（${result.reason.message.replace(/。$/, '')}）` : j.label];
      });
      if (failed.length > 0) {
        setSaveAllError(`一部の保存に失敗しました：${failed.join('、')}`);
      } else {
        setSaveAllFlash(true);
        setTimeout(() => setSaveAllFlash(false), 2000);
      }
      return failed.length === 0;
    } finally {
      setSavingAll(false);
    }
  }

  useEffect(() => {
    saveAllRef.current = () => {
      void handleSaveAll();
    };
  });

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveAllRef.current();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function askDelete() {
    if (!task) return;
    setDeletionImpact(null);
    setDeleteConfirmOpen(true);
    getTaskDeletionImpact(task.id)
      .then(setDeletionImpact)
      .catch(() => setDeletionImpact('unknown'));
  }

  async function handleDelete() {
    if (!task) return;
    setError(null);
    try {
      await deleteTask(task.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '問題の削除に失敗しました。');
      return;
    }
    navigate(`/teacher/exams/${examId}`);
  }

  async function handleExport() {
    if (!task) return;
    setExporting(true);
    setExportError(null);
    try {
      await exportTask(task.id);
    } catch (err) {
      setExportError(err instanceof ApiError ? err.message : 'エクスポートに失敗しました。');
    } finally {
      setExporting(false);
    }
  }

  // Applies an AiAssistPanel draft the teacher has already reviewed:
  // statement/starter code go straight into the (still-unsaved) basic-info
  // form state, test cases are created for real via the same bulk-create
  // endpoint "一括追加" uses (they've never had a separate draft state — an
  // empty row from "＋テストケースを追加" is already persisted immediately
  // too), and the solution is handed to SolutionEditor as an override it
  // must still be explicitly saved.
  async function handleApplyAiDraft(draft: AiAssistApplyDraft, caseMode: CaseMode) {
    if (!task) return;
    // Test cases first: if creating them fails (the error reaches the panel),
    // nothing of the draft is applied — no half-applied statement.
    let testCases: TaskDetail['testCases'] | null = null;
    if (draft.testCases.length > 0) {
      ({ testCases } = await bulkCreateTestCases(
        task.id,
        draft.testCases.map((tc, i) => ({ ...tc, isSample: i === 0 })),
        caseMode === 'replace',
      ));
      if (caseMode === 'replace') solutionCheck.close();
    }
    setTask((prev) =>
      prev
        ? {
            ...prev,
            statementMarkdown: draft.statementMarkdown,
            starterCode: draft.starterCode,
            ...(testCases ? { testCases } : {}),
          }
        : prev,
    );
    setAiSolutionOverride(draft.solutionCode);
    setAiApplyCounter((c) => c + 1);
  }

  async function handleAddAiTestCases(cases: { input: string; expectedOutput: string }[]) {
    if (!task || cases.length === 0) return;
    const { testCases } = await bulkCreateTestCases(
      task.id,
      cases.map((tc) => ({ ...tc, isSample: false })),
    );
    setTask((prev) => (prev ? { ...prev, testCases } : prev));
  }

  function handleApplyAiStarterCode(starterCode: string) {
    setTask((prev) => (prev ? { ...prev, starterCode } : prev));
  }

  async function applyTaskTemplate(tpl: TaskTemplate) {
    if (!task || applyingTemplate) return;
    setApplyingTemplate(true);
    setTemplateError(null);
    setTemplateMsg(null);
    try {
      setTask((prev) =>
        prev
          ? {
              ...prev,
              statementMarkdown: tpl.statementMarkdown,
              starterCode: tpl.starterCodeByLanguage[prev.language],
              comparisonMode: tpl.comparisonMode,
              floatTolerance: tpl.floatTolerance ?? prev.floatTolerance,
            }
          : prev,
      );
      // The model solution goes into its own (still unsaved) editor. Not with
      // a language change pending: that editor is for the saved language.
      if (task.language === solutionLanguage) {
        setAiSolutionOverride(tpl.solutionByLanguage[task.language]);
        setAiApplyCounter((c) => c + 1);
      }
      let addedCasesCount = 0;
      if (includeTemplateCases && tpl.sampleCases.length > 0) {
        const { testCases } = await bulkCreateTestCases(task.id, tpl.sampleCases, caseMode === 'replace');
        if (caseMode === 'replace') solutionCheck.close();
        setTask((prev) => (prev ? { ...prev, testCases } : prev));
        addedCasesCount = tpl.sampleCases.length;
      }
      setShowTemplatePicker(false);
      setTemplateMsg(
        addedCasesCount > 0
          ? `テンプレート「${tpl.name}」を適用し、テストケース ${addedCasesCount} 件を保存しました。問題文・初期コード・解答例はまだ保存されていません。`
          : `テンプレート「${tpl.name}」を適用しました（まだ保存されていません）。`,
      );
    } catch (err) {
      setTemplateError(
        err instanceof ApiError ? err.message : 'テンプレートのテストケース追加に失敗しました。',
      );
    } finally {
      setApplyingTemplate(false);
    }
  }

  function requestApplyTaskTemplate(tpl: TaskTemplate) {
    if (!task) return;
    const hasExisting =
      task.statementMarkdown.trim() !== '' ||
      !isUntouchedTemplate(task.starterCode ?? '') ||
      (solutionEditorRef.current?.getCode() ?? '').trim() !== '' ||
      (includeTemplateCases && task.testCases.length > 0);
    if (hasExisting) {
      setPendingTemplate(tpl);
    } else {
      void applyTaskTemplate(tpl);
    }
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
      const { testCase } = await createTestCase(taskId!, values);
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

  function handleQuickAddBoundaryCase(label: string, sampleInput: string) {
    addNewCase(sampleInput);
    setBoundaryFeedback(
      `境界値「${label}」のテストケースを一覧の最後に追加しました（未保存）。期待される出力を入力して保存するか、解答例で検証して実際の出力を期待値にしてください。`,
    );
  }

  // 解答例から境界値を提案: from the solution as it is in its editor.
  function openBoundarySuggestions() {
    if (!task) return;
    const code = solutionEditorRef.current?.getCode() ?? '';
    const suggestions = boundaryCandidates(code, task.testCases.map((tc) => tc.input));
    setBoundaryFeedback(
      suggestions.length > 0
        ? null
        : code.trim() === ''
          ? '境界値を提案するには、先に解答例コードを書いてください。'
          : '提案できる境界値がありません。整数だけの入力のテストケースが1件以上あり、解答例に「x >= 10」のような数との比較があるときに提案します。',
    );
    if (suggestions.length > 0) setBoundarySuggestions(suggestions);
  }

  async function addBoundaryCases(inputs: string[]) {
    if (!task) return;
    const { verified, excludedCount, unverifiedJava, unverifiedReason } = await verifyInputsWithSolution(
      { taskId: task.id, language: solutionLanguage },
      solutionEditorRef.current?.getCode() ?? '',
      inputs,
    );
    if (unverifiedJava) throw new Error(unverifiedReason ?? '解答例を実行できませんでした。');
    if (verified.length === 0) throw new Error('解答例が、選んだどの入力でも正常に終わりませんでした。');
    await handleAddAiTestCases(verified);
    setBoundarySuggestions(null);
    setBoundaryFeedback(
      `境界値のテストケースを ${verified.length} 件追加しました。${excludedCount > 0 ? `解答例がエラーになった ${excludedCount} 件は追加していません。` : ''}`,
    );
  }

  const [previewAsk, setPreviewAsk] = useState(false);
  const [addTaskError, setAddTaskError] = useState<string | null>(null);
  const addingTaskRef = useRef(false);
  async function handleAddNextTask() {
    if (!task || addingTaskRef.current || !(await confirmLeaveIfDirty(anyDirty)())) return;
    addingTaskRef.current = true;
    try {
      const { task: created } = await createNextTask(task.examId, (task.siblings?.length ?? 1) + 1, solutionLanguage, task);
      navigate(`/teacher/exams/${examId}/tasks/${created.id}`);
    } catch (err) {
      setAddTaskError(err instanceof ApiError ? err.message : '問題の追加に失敗しました。');
    } finally {
      addingTaskRef.current = false;
    }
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

  function handleInsertBoundaryToBulk(label: string, sampleInput: string) {
    setShowBulk(true);
    setBulkInsertSnippet((prev) => ({ seq: (prev?.seq ?? 0) + 1, text: sampleInput }));
    setBoundaryFeedback(`境界値「${label}」を一括追加欄に挿入しました。`);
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

  async function handleBulkImport(cases: BulkTestCase[], mode: CaseMode) {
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
        solutionCheck.close();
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

  // Unsaved edits of the form survive a crashed or reloaded tab.
  const backupKey = (part: string) =>
    task?.canEdit && profile ? taskEditorBackupKey(profile.id, task.id, part) : null;
  // Only the edited fields, so restoring them on a task changed meanwhile
  // doesn't bring back old values of the others.
  const formEdits =
    task && basicInfoDirty
      ? JSON.stringify({ ...changedFields<TaskFormFields>(JSON.parse(savedSnapshot), JSON.parse(taskFormKey(task))), expected: undefined })
      : '{}';
  const formBackup = useCodeBackup(backupKey('form'), formEdits, basicInfoDirty);
  function restoreForm() {
    const stored = formBackup.restore();
    if (stored === null) return;
    try {
      const fields = JSON.parse(stored) as Partial<TaskDetail>;
      setTask((prev) => (prev ? { ...prev, ...fields } : prev));
    } catch {
      // Written by this page; an unreadable one is simply not restored.
    }
  }

  const solutionLanguage: Language = savedLanguage ?? task?.language ?? 'C';
  // Per-test time/memory limits only apply to Java: the other languages run
  // with fixed limits equal to the browser's (judge/runner/shared/limits.js),
  // in the browser preview and on the judge alike.
  const showTestCaseLimits = task ? task.language === 'JAVA' : false;
  const anyDirty = basicInfoDirty || dirtyTestCaseIds.size > 0 || solutionDirty || wrongDirty;
  const readOnly = task ? !task.canEdit : false;
  // AI hints are shown only on the practice task page (PracticeTaskPage); an
  // EXAM task's setting would never reach a student, so it can't be changed
  // there (the stored value is kept for a copy made as practice).
  const aiHintAvailable = task?.examMode !== 'EXAM';
  useUnsavedGuard(anyDirty);

  useOnChange(anyDirty, (dirty) => {
    if (!dirty) setSaveAllError(null);
  });

  const unsavedSections: string[] = [];
  if (basicInfoDirty) unsavedSections.push('基本情報');
  if (dirtyTestCaseIds.size > 0) unsavedSections.push(`テストケース（${dirtyTestCaseIds.size}件）`);
  if (solutionDirty) unsavedSections.push('解答例コード');
  if (wrongDirty) unsavedSections.push('誤答例');

  if (loading) {
    return <PageSkeleton />;
  }

  if (!task) {
    return (
      <PageError
        message={error ?? '問題が見つかりません。'}
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: '試験', to: `/teacher/exams/${examId}` },
          { label: '問題' },
        ]}
      />
    );
  }

  const openPreview = () => navigate(`/teacher/tasks/${task.id}/preview`);

  const caseRows = [
    ...task.testCases.map((tc) => ({ tc, isNew: false, initialInput: undefined })),
    ...newCases.map((c) => ({ tc: c.blank, isNew: true, initialInput: c.initialInput })),
  ];

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: task.examTitle || '試験', to: `/teacher/exams/${examId}` },
          { label: task.title || '問題編集' },
        ]}
        beforeNavigate={confirmLeaveIfDirty(anyDirty)}
      />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader
          title={task.title || '問題編集'}
          badges={<span className="badge badge--neutral">{LANGUAGE_LABEL[solutionLanguage]}</span>}
          actions={
            <button
              type="button"
              onClick={() => (anyDirty ? setPreviewAsk(true) : openPreview())}
              className="btn btn--accent"
            >
              生徒画面でプレビュー
            </button>
          }
        >
          <TaskSiblingNav
            siblings={task.siblings ?? []}
            taskId={task.id}
            path={(id) => `/teacher/exams/${examId}/tasks/${id}`}
            beforeNavigate={confirmLeaveIfDirty(anyDirty)}
            onAdd={readOnly ? undefined : () => void handleAddNextTask()}
          />
        </PageHeader>
        <ErrorText className="mb-3 text-sm">{addTaskError}</ErrorText>
        <ConfirmDialog
          open={previewAsk}
          title="保存していない変更があります"
          message={`プレビューには、保存した内容が表示されます。${
            task.examPublished ? '公開中なので、保存するとすぐ生徒の画面に反映されます。' : ''
          }`}
          confirmLabel="保存してプレビュー"
          cancelLabel="編集を続ける"
          tone="primary"
          onConfirm={() => {
            setPreviewAsk(false);
            void handleSaveAll().then((saved) => saved && openPreview());
          }}
          onCancel={() => setPreviewAsk(false)}
        >
          <button
            type="button"
            className="btn btn--sm mb-3"
            onClick={() => {
              setPreviewAsk(false);
              openPreview();
            }}
          >
            変更を破棄してプレビュー
          </button>
        </ConfirmDialog>

      {/* This page has 3 independently-saved sections (below); this banner is
          the one place that shows every unsaved one at once, so a save click
          in one section is never mistaken for saving another. */}
      {(unsavedSections.length > 0 || saveAllError || saveAllFlash) && (
        <div
          className={`sticky top-0 z-20 mb-4 rounded border bg-base px-3 py-2 text-sm shadow-sm ${
            unsavedSections.length > 0 || saveAllError ? 'border-warning' : 'border-success'
          }`}
        >
          {unsavedSections.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-warning">
                ● 未保存の変更があります： {unsavedSections.join('、')}
              </span>
              <button
                type="button"
                onClick={() => void handleSaveAll()}
                disabled={savingAll}
                title="すべての未保存セクションを一括保存します (Ctrl+S / Cmd+S)"
                className="btn btn--primary btn--sm"
              >
                {savingAll ? 'すべて保存中...' : 'すべて保存'}
              </button>
            </div>
          ) : saveAllFlash ? (
            <span className="font-bold text-success">✓ すべての変更を保存しました</span>
          ) : null}
          <ErrorText className="mt-1 text-xs">{saveAllError}</ErrorText>
        </div>
      )}

      {readOnly ? (
        <ReadOnlyNotice />
      ) : (
        <>
          {formBackup.pending && (
            <div className="mb-4">
              <RestoreBackupBanner
                backup={formBackup.pending}
                savedLabel="保存済みの基本情報"
                onRestore={restoreForm}
                onDiscard={formBackup.discard}
              />
            </div>
          )}
          <RegradeStatus job={regrade.job} error={regrade.error} />
          <TaskUsageNotice
            taskId={task.id}
            // Whatever was just saved; test case rows in `task` are saved ones.
            version={`${savedSnapshot}|${JSON.stringify(task.testCases)}|${regradeCount}`}
            busy={regrade.busy}
            onRegrade={() => setRegradeConfirmOpen(true)}
          />
        </>
      )}
      {/* Viewing an exam the teacher may not edit: every control below is
          disabled, and the code editors are read-only (ReadOnlyContext). */}
      <ReadOnlyContext.Provider value={readOnly}>
      <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
      <form onSubmit={handleSave} aria-label="基本情報" className="editor-layout page-section">
        <div className="editor-layout__main card">
          <div className="card__header">
            <h2 className="card__title">基本情報</h2>
          </div>

        <label className="field-label" htmlFor="task-title">
          タイトル
        </label>
        <input
          id="task-title"
          className={`mb-3 ${inputClass}`}
          value={task.title}
          onChange={(e) => setTask({ ...task, title: e.target.value })}
          required
        />

        {(task.objectives?.length ?? 0) > 0 && (
          <>
            <label className="field-label flex items-center" htmlFor="task-objective">
              学習のねらい
              <HelpPopover
                label="学習のねらいについて"
                text="この問題で確かめたいこと（試験の「問題」タブで設定したねらい）を選びます。生徒には表示されません。AI作問サポートの下書き生成・問題文チェックにも使われます。"
              />
            </label>
            <select
              id="task-objective"
              className={`mb-3 ${inputClass}`}
              value={task.objectiveId ?? ''}
              onChange={(e) => setTask({ ...task, objectiveId: e.target.value || null })}
            >
              <option value="">（ねらいなし）</option>
              {task.objectives!.map((o, i) => (
                <option key={o.id} value={o.id}>
                  {objectiveLabel(i, o.unit)}: {o.description}
                </option>
              ))}
            </select>
          </>
        )}

        {countScaffoldTodos(task.statementMarkdown) > 0 && (
          <p className="callout callout--caution mb-3 px-3 py-2 text-sm">
            この問題は問題枠として作られました。問題文の「{SCAFFOLD_TODO_MARK}」の箇所を書き換えてください
            {aiAssistEnabled ? '（AI作問サポートの「新規下書き生成」で、ねらいに沿った下書きを作ることもできます）' : ''}。
          </p>
        )}

        {aiAssistEnabled && (
          <ErrorBoundary fallback={<CrashPanel name="AI作問サポート" />}>
          <Suspense fallback={<p className="mb-3 text-xs text-muted">読み込み中...</p>}>
            <AiAssistPanel
              taskId={task.id}
              language={task.language}
              objective={task.objectives?.find((o) => o.id === task.objectiveId)}
              hasExistingContent={
                (task.statementMarkdown.trim() !== '' && countScaffoldTodos(task.statementMarkdown) === 0) ||
                !isUntouchedTemplate(task.starterCode ?? '')
              }
              existingTask={{
                title: task.title,
                statementMarkdown: task.statementMarkdown,
                language: task.language,
                comparisonMode: task.comparisonMode,
                testCases: task.testCases.map((tc) => ({
                  input: tc.input,
                  expectedOutput: tc.expectedOutput,
                  isSample: tc.isSample,
                })),
                solutionCode: aiSolutionOverride ?? findSolution(task, task.language),
              }}
              getCurrentSolutionCode={() =>
                solutionEditorRef.current?.getCode() ??
                aiSolutionOverride ??
                findSolution(task, task.language)
              }
              onApply={handleApplyAiDraft}
              onAddTestCases={handleAddAiTestCases}
              onApplyStarterCode={handleApplyAiStarterCode}
            />
          </Suspense>
          </ErrorBoundary>
        )}

        {(task.statementMarkdown.trim() === '' || showTemplatePicker) && (
        <div className="well mb-3 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-muted">
              定型テンプレートを適用（AI不要・{LANGUAGE_LABEL[task.language]}）
            </span>
            {task.statementMarkdown.trim() !== '' && (
              <button type="button" onClick={() => setShowTemplatePicker(false)} className="btn btn--sm px-2.5">
                閉じる
              </button>
            )}
          </div>

          {(
            <div className="mt-2">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted">
                  問題文の骨子（【問題】【入力形式】【出力形式】【制約】）と {LANGUAGE_LABEL[task.language]} の入力読み取り済み初期コード・解答例を挿入します。
                </p>
                <label className="flex items-center gap-1.5 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={includeTemplateCases}
                    onChange={(e) => setIncludeTemplateCases(e.target.checked)}
                  />
                  サンプル・境界値テストケースも追加
                </label>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {TASK_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    disabled={applyingTemplate}
                    onClick={() => requestApplyTaskTemplate(tpl)}
                    className="btn p-2.5 text-left font-normal"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-default">{tpl.name}</span>
                      {tpl.comparisonMode === 'FLOAT' && (
                        <span className="badge badge--accent text-2xs">
                          FLOAT
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted">{tpl.description}</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {templateMsg && (
            <p className="mt-2 text-xs font-semibold text-success" role="status" aria-live="polite">
              {templateMsg}
            </p>
          )}
          {templateError && (
            <p className="mt-2 text-xs text-danger" role="alert">
              {templateError}
            </p>
          )}
        </div>
        )}

        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center text-sm text-muted">
            <label htmlFor="task-statement">問題文（Markdown）</label>
            <HelpPopover
              label="問題文の画像について"
              text="画像は「画像を挿入」のほか、クリップボードからの貼り付け（Ctrl+V / Cmd+V）やドラッグ＆ドロップでも挿入できます（PNG / JPEG / GIF / WebP）。"
            />
          </span>
          <div className="flex items-center gap-2">
            {task.statementMarkdown.trim() !== '' && (
              <button
                type="button"
                onClick={() => setShowTemplatePicker((v) => !v)}
                aria-expanded={showTemplatePicker}
                className="btn btn--xs text-xs"
              >
                定型テンプレート
              </button>
            )}
            <label className="btn btn--xs cursor-pointer focus-within:outline-2 focus-within:outline-accent focus-within:outline-offset-2 text-xs">
              {images.uploading ? 'アップロード中...' : '画像を挿入'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="sr-only"
                disabled={images.uploading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) images.insertImage(file);
                }}
              />
            </label>
            <div
              role="group"
              aria-label="問題文の表示モード"
              className="flex overflow-hidden rounded border border-default text-xs"
            >
              {(
                [
                  ['edit', '編集'],
                  ['split', '分割'],
                  ['preview', 'プレビュー'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={statementView === value}
                  onClick={() => setStatementView(value)}
                  className={`px-2 py-0.5 font-semibold ${
                    statementView === value
                      ? 'bg-accent text-on-accent'
                      : 'bg-surface text-muted hover:bg-raised'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
        {images.uploading && (
          <p className="mb-1 text-xs font-semibold text-accent" role="status" aria-live="polite">
            画像をアップロード中...
          </p>
        )}
        {images.error && (
          <p className="mb-1 text-xs text-danger" role="alert">
            {images.error}
          </p>
        )}
        {statementView === 'preview' ? (
          <div className="well markdown-body mb-3 p-3">
            <MarkdownBody headingOffset={2}>{task.statementMarkdown}</MarkdownBody>
          </div>
        ) : statementView === 'split' ? (
          <div className="mb-3 grid grid-cols-1 gap-2 md:grid-cols-2">
            <textarea
              id="task-statement"
              ref={images.textareaRef}
              rows={16}
              className={`${codeClass}${images.dragOver ? ' is-drop-target' : ''}`}
              value={task.statementMarkdown}
              onChange={(e) => setTask({ ...task, statementMarkdown: e.target.value })}
              onPaste={images.onPaste}
              onDragOver={images.onDragOver}
              onDragLeave={images.onDragLeave}
              onDrop={images.onDrop}
            />
            <div className="well markdown-body max-h-[26rem] overflow-y-auto p-3">
              <MarkdownBody headingOffset={2}>{task.statementMarkdown}</MarkdownBody>
            </div>
          </div>
        ) : (
          <textarea
            ref={images.textareaRef}
            id="task-statement"
            rows={14}
            className={`mb-3 ${codeClass}${images.dragOver ? ' is-drop-target' : ''}`}
            value={task.statementMarkdown}
            onChange={(e) => setTask({ ...task, statementMarkdown: e.target.value })}
            onPaste={images.onPaste}
            onDragOver={images.onDragOver}
            onDragLeave={images.onDragLeave}
            onDrop={images.onDrop}
          />
        )}

        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted">初期テンプレートコード（{LANGUAGE_LABEL[task.language]}）</span>
          {(task.starterCode ?? '').trim() === '' && (
            <button
              type="button"
              className="btn btn--xs text-xs"
              onClick={() => setTask({ ...task, starterCode: LANGUAGE_TEMPLATE[task.language] })}
            >
              ひな形を入れる
            </button>
          )}
        </div>
        <div className="mb-3">
          <CodeEditor
            value={task.starterCode ?? ''}
            onChange={(v) => setTask({ ...task, starterCode: v })}
            language={MONACO_LANGUAGE[task.language]}
            height={220}
            onCmdS={() => saveAllRef.current()}
          />
        </div>

        <ExplanationFields
          explanation={task.explanationMarkdown}
          showSolution={task.solutionAfterSolved}
          practice={task.examMode === 'PRACTICE'}
          onChange={(patch) => setTask((prev) => prev && { ...prev, ...patch })}
        />

        </div>

        <aside className="editor-layout__aside" aria-label="採点と公開の設定">
          <div className="card space-y-3">
            <h3 className="card__title">採点</h3>
            <div className="flex flex-wrap gap-3">
              <div>
                <label className="field-label" htmlFor="task-points">
                  配点
                </label>
                <NumberInput
                  id="task-points"
                  integer
                  min={0}
                  max={10000}
                  className={`w-24 ${inputClass}`}
                  value={task.points}
                  onValueChange={(points) => setTask({ ...task, points })}
                />
              </div>
            </div>
            <div>
              <label className="mb-1 flex items-center text-sm text-muted" htmlFor="task-language">
                解答言語
                <HelpPopover text="生徒はこの問題をここで指定した言語のみで解答します（生徒側に言語の選択肢はありません）。" />
              </label>
            <select
              id="task-language"
              className={`w-full ${inputClass}`}
              value={task.language}
              onChange={(e) => {
                const language = e.target.value as Language;
                // Swap in the new language's template only if the field is
                // still blank or an untouched template — never clobber code
                // the teacher has written.
                const starterCode = isUntouchedTemplate(task.starterCode ?? '')
                  ? LANGUAGE_TEMPLATE[language]
                  : task.starterCode;
                setTask({ ...task, language, starterCode });
              }}
            >
              {ALL_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {LANGUAGE_LABEL[lang]}
                </option>
              ))}
            </select>
            </div>
          <div>
            <label className="field-label" htmlFor="task-comparison">
              出力の比較方法
            </label>
            <select
              id="task-comparison"
              className={`w-full ${inputClass}`}
              value={task.comparisonMode}
              onChange={(e) =>
                setTask({ ...task, comparisonMode: e.target.value as ComparisonMode })
              }
            >
              {(Object.keys(COMPARISON_MODE_LABEL) as ComparisonMode[]).map((m) => (
                <option key={m} value={m}>
                  {COMPARISON_MODE_LABEL[m]}
                </option>
              ))}
            </select>
          </div>
          {task.comparisonMode === 'FLOAT' && (
            <div>
              <div className="flex items-center gap-1">
                <label className="field-label" htmlFor="task-float-tol">
                  許容誤差
                </label>
                <HelpPopover
                  label="許容誤差の説明"
                  text="小数の丸めの違いを許すための値です。差がこの値以内か、大きい方の数にこの値を掛けた幅以内なら一致とします。たとえば 0.01 なら、期待値 1000.0 に対して ±10 まで正解になります。0.000001 のような小さい値をおすすめします。整数どうし（個数や番号など）は、この値に関係なく完全一致で比べます。"
                />
              </div>
              <NumberInput
                id="task-float-tol"
                min={0}
                exclusiveMin
                className={`w-32 ${inputClass}`}
                value={task.floatTolerance}
                onValueChange={(floatTolerance) => setTask({ ...task, floatTolerance })}
              />
            </div>
          )}
            <label className="flex items-center gap-2 text-sm text-muted">
              <input
                type="checkbox"
                checked={task.allowPartialCredit}
                onChange={(e) => setTask({ ...task, allowPartialCredit: e.target.checked })}
              />
              部分点を認める
              <HelpPopover text="通過したテストケース数に比例した点数（四捨五入）にします。既定は、全テストケースが AC のときだけ満点で、それ以外は0点です。" />
            </label>
          <div>
            <label className="mb-1 flex items-center gap-2 text-sm text-muted">
              <input
                type="checkbox"
                checked={task.aiHintEnabled}
                disabled={!aiHintAvailable}
                onChange={(e) => setTask({ ...task, aiHintEnabled: e.target.checked })}
              />
              AIヒントを許可する（演習モードのみ）
              <HelpPopover text={AI_HINT_ENABLED_HELP_TEXT} />
            </label>
            {task.aiHintEnabled && aiHintAvailable && (
              <div className="mt-2">
                <label
                  className="mb-1 flex items-center text-sm text-muted"
                  htmlFor="task-ai-hint-max-stage"
                >
                  公開する最大段階
                  <HelpPopover text={AI_HINT_MAX_STAGE_HELP_TEXT} />
                </label>
                <select
                  id="task-ai-hint-max-stage"
                  className="input"
                  value={task.aiHintMaxStage}
                  onChange={(e) =>
                    setTask({ ...task, aiHintMaxStage: Number(e.target.value) })
                  }
                >
                  <option value={1}>ヒント1まで（着眼点のみ）</option>
                  <option value={2}>ヒント2まで（確かめ方まで）</option>
                  <option value={3}>ヒント3まで（見直す場所まで）</option>
                </select>
              </div>
            )}
          </div>
          </div>

          <div className="card space-y-3">
            <h3 className="card__title">問題バンク</h3>
            <div>
            <label className="field-label" htmlFor="task-tags">
              タグ
            </label>
            <TagInput
              id="task-tags"
              value={task.tags}
              onChange={(tags) => setTask((prev) => (prev ? { ...prev, tags } : prev))}
              suggestions={bankTags}
              placeholder="例: 再帰（Enter で追加）"
            />
            </div>
            <label className="flex items-center gap-2 text-sm text-muted">
              <input
                type="checkbox"
                checked={task.isPublic}
                onChange={(e) => setTask({ ...task, isPublic: e.target.checked })}
              />
              問題バンクで公開する
              <HelpPopover text="オンにすると、ほかの教員の問題バンク検索にも表示されます（既定は自分だけに表示）。" />
            </label>
          </div>

          {!aiAssistEnabled && (
            <p className="text-xs text-muted">
              AI作問サポートは無効です。
              <GuardedLink to="/settings/ai" beforeNavigate={confirmLeaveIfDirty(anyDirty)} className="link">
                設定の「AI機能」
              </GuardedLink>
              から有効にできます。
            </p>
          )}
        </aside>

        <div className="form-actions editor-layout__actions">
          <button type="submit" disabled={saving || !basicInfoDirty} className="btn btn--primary">
            {saving ? '保存中...' : '基本情報を保存'}
          </button>
          {basicInfoDirty ? (
            <span className="text-xs font-bold text-warning">● 未保存</span>
          ) : savedFlash ? (
            <span className="text-xs font-bold text-success">保存しました</span>
          ) : null}
          <ErrorText className="text-sm">{error}</ErrorText>
          <ErrorText className="text-sm">{exportError}</ErrorText>
          <span className="ml-auto">
            <MenuButton
              label={<MoreIcon />}
              ariaLabel="問題のその他の操作"
              className="btn px-2.5"
              items={[
                {
                  label: exporting ? 'エクスポート中...' : 'エクスポート',
                  description: 'この問題をファイルに書き出します（別の試験へのインポート用）',
                  disabled: exporting,
                  onSelect: handleExport,
                },
                {
                  label: '問題を削除',
                  danger: true,
                  disabled: readOnly,
                  onSelect: askDelete,
                },
              ]}
            />
          </span>
        </div>
      </form>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="問題を削除"
        message={deletionMessage(task.title, deletionImpact)}
        confirmLabel="削除する"
        onConfirm={() => {
          setDeleteConfirmOpen(false);
          void handleDelete();
        }}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

      <ConfirmDialog
        open={regradeConfirmOpen}
        title="既存の提出を再採点"
        message={
          task.examMode === 'PRACTICE'
            ? 'この問題について、生徒ごとの最新の提出と正解した提出を、保存済みのテストケース・比較設定・配点で再採点します。生徒の「正解済み」は新しい判定になり、提出したときの判定も履歴に残ります。よろしいですか？'
            : 'この問題の既存の提出をすべて、保存済みのテストケース・比較設定・配点で再採点します。提出の判定・得点が上書きされます。よろしいですか？'
        }
        confirmLabel="再採点する"
        onConfirm={() => {
          setRegradeConfirmOpen(false);
          void regrade.start({ taskId: task.id });
        }}
        onCancel={() => setRegradeConfirmOpen(false)}
      />

      <ConfirmDialog
        open={pendingTemplate !== null}
        title="定型テンプレートを適用"
        message={
          pendingTemplate
            ? `テンプレート「${pendingTemplate.name}」を適用すると、現在の問題文・初期テンプレートコード・出力比較設定・解答例が上書きされます（保存するまでは確定しません）。よろしいですか？`
            : ''
        }
        confirmLabel="上書きして適用"
        onConfirm={() => {
          const tpl = pendingTemplate;
          setPendingTemplate(null);
          if (tpl) void applyTaskTemplate(tpl);
        }}
        onCancel={() => setPendingTemplate(null)}
      >
        {includeTemplateCases && task.testCases.length > 0 && (
          <CaseModeChoice existing={task.testCases.length} value={caseMode} onChange={setCaseMode} />
        )}
      </ConfirmDialog>

      <section aria-labelledby="test-cases-heading" className="page-section">
        <div className="section-header">
          <div className="section-header__titles">
            <h2 id="test-cases-heading" className="section-header__title flex items-center">
              テストケース
              <HelpPopover
                label="テストケースの保存について"
                text="各テストケースは、行ごとの「このテストケースを保存」で個別に保存されます（基本情報とは別）。「+ テストケースを追加」で増やした行は、保存するまで採点に使われません。上部の「すべて保存」でまとめて保存することもできます。"
              />
            </h2>
            <span className="section-header__meta">
              {task.testCases.length}件（サンプル {task.testCases.filter((tc) => tc.isSample).length}件）
              {newCases.length > 0 && `・まだ保存していない行 ${newCases.length}件`}
            </span>
          </div>
          <div className="section-header__actions">
            <BoundaryChecklistPopover
              onAddCase={handleQuickAddBoundaryCase}
              onInsertBulk={handleInsertBoundaryToBulk}
            />
            <button type="button" onClick={openBoundarySuggestions} className="btn">
              解答例から境界値を提案
            </button>
            <button type="button" onClick={() => setShowBulk((v) => !v)} className="btn">
              {showBulk ? '一括追加を閉じる' : '一括追加'}
            </button>
            <button
              type="button"
              onClick={() => addNewCase()}
              className="btn btn--primary"
            >
              + テストケースを追加
            </button>
            <MenuButton
              label={<MoreIcon />}
              ariaLabel="テストケースのその他の操作"
              className="btn px-2.5"
              items={[
                {
                  label: regrade.busy ? '再採点中...' : '既存の提出を再採点',
                  description: '現在のテストケース・比較設定で、この問題の既存の提出を judge で採点し直します',
                  disabled: regrade.busy,
                  onSelect: () => setRegradeConfirmOpen(true),
                },
              ]}
            />
          </div>
        </div>
        {boundaryFeedback && (
          <p className="mb-2 text-xs text-accent" role="status" aria-live="polite">
            {boundaryFeedback}
          </p>
        )}
        {testCaseListError && (
          <p className="mb-2 text-sm text-danger">{testCaseListError}</p>
        )}

        {showBulk && (
          <BulkTestCasePanel
            busy={bulkBusy}
            error={bulkError}
            existingCases={task.testCases}
            taskTitle={task.title}
            withLimits={showTestCaseLimits}
            insertSnippet={bulkInsertSnippet}
            onImport={handleBulkImport}
          />
        )}

        {task.testCases.length > 0 && !readOnly && (
          <TestCaseSelectionBar
            total={task.testCases.length}
            selected={selectedCaseIds.size}
            busy={bulkEditing}
            onSelectAll={(all) => setSelectedCaseIds(new Set(all ? task.testCases.map((tc) => tc.id) : []))}
            onSetSample={(isSample) => void changeSelected((id, ids) => bulkSetSample(id, ids, isSample))}
            onDelete={() => void changeSelected(bulkDeleteTestCases)}
          />
        )}

        {caseRows.length > 0 && (
        <div className="card card--flush card--divided">
          {caseRows.map(({ tc, isNew, initialInput }, i) => (
            <div
              key={rowKeys.get(tc.id) ?? tc.id}
              data-case-row
              onDragOver={(e) => {
                if (!isNew && tcDragIndex !== null) e.preventDefault();
              }}
              onDrop={(e) => {
                if (tcDragIndex === null) return;
                e.preventDefault();
                void reorderTestCases(tcDragIndex, i);
                setTcDragIndex(null);
              }}
              className={tcDragIndex === i ? 'opacity-50' : ''}
            >
              <TestCaseRow
                ref={(handle) => {
                  if (handle) testCaseRefs.current.set(tc.id, handle);
                  else testCaseRefs.current.delete(tc.id);
                }}
                testCase={tc}
                onCreate={isNew ? (values) => createNewCase(tc.id, values) : undefined}
                initialInput={initialInput}
                onUpdated={(updated) =>
                  setTask((prev) =>
                    prev
                      ? {
                          ...prev,
                          testCases: prev.testCases.map((t) => (t.id === updated.id ? updated : t)),
                        }
                      : prev,
                  )
                }
                onDeleted={(id) => {
                  toggleSelected(id, false);
                  handleTestCaseDirtyChange(id, false);
                  if (isNew) {
                    setNewCases((prev) => prev.filter((c) => c.blank.id !== id));
                    return;
                  }
                  setTask((prev) =>
                    prev
                      ? {
                          ...prev,
                          // Renumbered like the server does.
                          testCases: prev.testCases
                            .filter((t) => t.id !== id)
                            .map((t, order) => ({ ...t, order })),
                        }
                      : prev,
                  );
                }}
                onDuplicate={isNew ? undefined : handleDuplicateTestCase}
                onDirtyChange={(dirty) => handleTestCaseDirtyChange(tc.id, dirty)}
                showLimits={showTestCaseLimits}
                label={`テストケース ${i + 1}`}
                defaultCollapsed={foldedCaseIds.has(tc.id)}
                focusOnMount={tc.id === addedCaseId && !initialInput}
                leading={isNew ? undefined : (
                  <>
                  <input
                    type="checkbox"
                    aria-label={`テストケース ${i + 1} を選択`}
                    checked={selectedCaseIds.has(tc.id)}
                    onChange={(e) => toggleSelected(tc.id, e.target.checked)}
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
                      onClick={() => reorderTestCases(i, i - 1)}
                      disabled={i === 0}
                      aria-label={`テストケース ${i + 1} を上に移動`}
                      className="icon-btn"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      onClick={() => reorderTestCases(i, i + 1)}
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
      </section>

      <SolutionEditor
        ref={solutionEditorRef}
        key={`${task.id}-${solutionLanguage}-${aiApplyCounter}`}
        taskId={task.id}
        backupKey={backupKey(`solution:${solutionLanguage}`)}
        language={solutionLanguage}
        languageChangePending={task.language !== solutionLanguage}
        starterCode={task.starterCode ?? ''}
        initialCode={aiSolutionOverride ?? findSolution(task, solutionLanguage)}
        initialSavedCode={findSolution(task, solutionLanguage)}
        canCheck={task.testCases.length > 0 || newCaseIds.some((id) => dirtyTestCaseIds.has(id))}
        checking={solutionCheck.checking}
        dirtyTestCaseCount={dirtyTestCaseIds.size}
        onRunCheck={(code) => solutionCheck.run(code, solutionLanguage)}
        onSaved={(language, code) => {
          solutionCheck.recordAfterSave();
          // Keep task.solutions current, so a remount (AI apply, language
          // change) starts from what was just saved, not the page-load copy.
          setTask((prev) =>
            prev
              ? {
                  ...prev,
                  solutions: [
                    ...prev.solutions.filter((s) => s.language !== language),
                    { id: '', taskId: prev.id, language, code },
                  ],
                }
              : prev,
          );
        }}
        onDirtyChange={setSolutionDirty}
        onCmdS={() => saveAllRef.current()}
      />

      {(solutionCheck.rows || solutionCheck.error) && (
        <SolutionCheckPanel
          rows={solutionCheck.rows}
          error={solutionCheck.error}
          applyingBulk={solutionCheck.applyingBulk}
          staleIds={solutionCheck.staleIds}
          previewCheck={solutionCheck.previewCheck}
          weakTests={solutionCheck.weakTests}
          onApply={solutionCheck.applyActual}
          onApplyBulk={solutionCheck.applyBulk}
          onDismiss={solutionCheck.close}
        />
      )}
      <WrongAnswersEditor
        ref={wrongAnswersRef}
        taskId={task.id}
        saved={task.wrongAnswers}
        onSaved={(wrongAnswers) => setTask((prev) => (prev ? { ...prev, wrongAnswers } : prev))}
        onDirtyChange={setWrongDirty}
      />
      {boundarySuggestions && (
        <BoundarySuggestDialog
          inputs={boundarySuggestions}
          onAdd={addBoundaryCases}
          onClose={() => setBoundarySuggestions(null)}
        />
      )}
      </fieldset>
      </ReadOnlyContext.Provider>
      </main>
    </div>
  );
}

