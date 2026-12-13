import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type Ref,
} from 'react';
import { useNavigate, useParams } from '../lib/routerContext';
import { MarkdownBody } from '../components/MarkdownBody';
import {
  getTask,
  updateTask,
  deleteTask,
  createTestCase,
  bulkCreateTestCases,
  updateTestCase,
  upsertSolution,
  checkSolution,
  regradeTask,
  exportTask,
} from '../api/tasks';
import { getTaskBankTags } from '../api/taskBank';
import { ApiError } from '../api/client';
import { uploadTaskImage } from '../api/uploads';
import type { ComparisonMode, Language, TaskDetail, TestCase } from '../types/exam';
import { COMPARISON_MODE_LABEL, compareOutput } from '../lib/compareOutput';
import {
  ALL_LANGUAGES,
  isServerExec,
  LANGUAGE_LABEL,
  LANGUAGE_TEMPLATE,
  MONACO_LANGUAGE,
  isUntouchedTemplate,
} from '../lib/language';
import { runClientSide } from '../runner/clientRunner';
import type { AiAssistApplyDraft } from '../components/AiAssistPanel';
import { isAiAssistEnabled, onAiAssistSettingsChanged } from '../ai/aiAssistSettings';
import {
  TestCaseRow,
  type TestCaseDuplicatePayload,
  type TestCaseRowHandle,
} from '../components/TestCaseRow';
import { SampleDiff } from '../components/SampleDiff';
import { CodeEditor } from '../components/CodeEditor';
import { BackHeader } from '../components/BackHeader';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FileLoadButton } from '../components/FileLoadButton';
import { HelpPopover } from '../components/HelpPopover';
import { PageSkeleton } from '../components/Skeleton';
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { changedOrders, moveItem } from '../lib/reorder';
import {
  exportCasesToCsv,
  exportCasesToJson,
  parseBulkCases,
  parseCsvTsvCases,
  parseJsonCases,
  type BulkTestCase,
} from '../lib/bulkTestCases';
import { TASK_TEMPLATES, type TaskTemplate } from '../lib/taskTemplates';

// Lazy: AiAssistPanel pulls in @mlc-ai/web-llm (several MB) via ../ai/
// aiAssist — only worth fetching once we already know AI作問サポート is
// enabled for this browser (checked below with the lightweight
// aiAssistSettings.ts, which has no such dependency), not just from opening
// this page.
const AiAssistPanel = lazy(() => import('../components/AiAssistPanel'));

type SolutionCheckStatus = 'match' | 'mismatch' | 'error' | 'timeout' | 'missing';

interface SolutionCheckRow {
  testCaseId: string;
  label: string;
  isSample: boolean;
  expected: string;
  actual: string | null;
  status: SolutionCheckStatus;
  timeMs?: number;
}

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

const inputClass =
  'w-full rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg';
const codeClass =
  'w-full rounded border border-mp-border bg-mp-bg px-3 py-2 font-mono text-sm text-mp-fg';

const AI_HINT_ENABLED_HELP_TEXT =
  'この問題を演習モードで解いている生徒に、段階的なAIヒント機能を提供します（試験モードのタスクとして使われている場合は、このチェックの有無にかかわらず影響しません）。ヒントは生徒のブラウザ内で完結するAIモデル（生徒自身がブラウザでオプトインした場合のみ動作）が生成し、問題文・現在のコード・直近の実行結果をもとに作られます。生徒のコードや解答はこのサーバーやAIモデルの外部には送信されません。' +
  '\n\n注意: AIモデルは指示に完全には従いません。特にヒント3（修正方針）は、単純な問題では答えに近い内容になることがあります（実際に確認済み）。不安な場合は「公開する最大段階」で1や2に制限してください。';

const AI_HINT_MAX_STAGE_HELP_TEXT =
  '生徒に公開するヒントの段階数の上限です。\n\n' +
  'ヒント1（着眼点）: どのあたりに注目すべきかという抽象的な指摘のみ。\n' +
  'ヒント2（疑わしい箇所）: コードのどのあたりが疑わしいかをやや具体的に指摘（修正内容そのものには触れません）。\n' +
  'ヒント3（修正方針）: どう直せばよいかの考え方を説明します。単純な問題では答えに近い内容になることがあるため、成績に影響しうる問題や、自力で解かせたい問題では1や2への制限を検討してください。';

// The subset of task fields the main form's "保存" persists — used to detect
// unsaved edits (test cases and the reference solution save independently via
// their own buttons, so they're deliberately excluded here).
function taskFormKey(t: TaskDetail): string {
  return JSON.stringify({
    title: t.title,
    order: t.order,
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
  });
}

function parseTagsInput(text: string): string[] {
  return [...new Set(text.split(',').map((t) => t.trim()).filter(Boolean))];
}

export function TaskEditorPage() {
  const { examId, taskId } = useParams<{ examId: string; taskId: string }>();
  const navigate = useNavigate();
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [statementView, setStatementView] = useState<'edit' | 'split' | 'preview'>('edit');
  // The one currently-mounted statement <textarea> (edit or split mode are
  // mutually exclusive with each other and with preview) — used to insert an
  // uploaded image's Markdown at the cursor rather than always at the end.
  const statementTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [imageUploading, setImageUploading] = useState(false);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  const [statementDragOver, setStatementDragOver] = useState(false);
  // "解答例でテストケースを検証" results — one row per test case, or an error /
  // compile-failure message.
  const [checking, setChecking] = useState(false);
  const [checkRows, setCheckRows] = useState<SolutionCheckRow[] | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [applyingBulk, setApplyingBulk] = useState(false);
  // Snapshot (taskFormKey) of the last server-persisted state of the main
  // form, so an "unsaved changes" hint can be shown while the current fields
  // differ from it.
  const savedSnapshotRef = useRef('');
  const [showBulk, setShowBulk] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkInsertSnippet, setBulkInsertSnippet] = useState<{ seq: number; text: string } | null>(
    null,
  );
  const [boundaryBusy, setBoundaryBusy] = useState(false);
  const [boundaryFeedback, setBoundaryFeedback] = useState<string | null>(null);
  const [regrading, setRegrading] = useState(false);
  const [regradeMsg, setRegradeMsg] = useState<string | null>(null);
  const [regradeConfirmOpen, setRegradeConfirmOpen] = useState(false);
  const [tcDragIndex, setTcDragIndex] = useState<number | null>(null);
  const [testCaseReorderError, setTestCaseReorderError] = useState<string | null>(null);
  // This page has three independently-saved sections (basic info / each test
  // case row / the reference solution) — each aggregated here so one banner
  // can show every unsaved section at once instead of leaving the teacher to
  // notice a missed "保存" click on a section they've scrolled away from.
  const [dirtyTestCaseIds, setDirtyTestCaseIds] = useState<Set<string>>(new Set());
  const [solutionDirty, setSolutionDirty] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [saveAllError, setSaveAllError] = useState<string | null>(null);
  const [saveAllFlash, setSaveAllFlash] = useState(false);
  const testCaseRefs = useRef<Map<string, TestCaseRowHandle>>(new Map());
  const solutionEditorRef = useRef<SolutionEditorHandle | null>(null);
  const saveAllRef = useRef<() => void>(() => {});
  // Task-bank fields. `tagsText` is the raw comma-separated input the teacher
  // is typing — kept separate from `task.tags` (the parsed array actually
  // saved) so an in-progress "abc, " doesn't get silently collapsed mid-edit.
  const [tagsText, setTagsText] = useState('');
  const [bankTags, setBankTags] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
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
  const [applyingTemplate, setApplyingTemplate] = useState(false);
  const [templateMsg, setTemplateMsg] = useState<string | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);

  useEffect(() => onAiAssistSettingsChanged(() => setAiAssistEnabledState(isAiAssistEnabled())), []);

  // An override is only meant to seed SolutionEditor for the language it was
  // generated for — clear it on a language change so switching away and
  // back doesn't leak a stale AI draft into an unrelated language's editor.
  useEffect(() => {
    setAiSolutionOverride(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.language]);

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

  async function load() {
    if (!taskId) return;
    setLoading(true);
    try {
      const { task } = await getTask(taskId);
      savedSnapshotRef.current = taskFormKey(task);
      setTagsText(task.tags.join(', '));
      // Pre-fill the starter-code field with the language's skeleton when the
      // task has none yet (leaves the form marked "未保存" so the teacher saves it).
      if (!task.starterCode || task.starterCode.trim() === '') {
        setTask({ ...task, starterCode: LANGUAGE_TEMPLATE[task.language] });
      } else {
        setTask(task);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '問題の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  async function saveBasicInfo() {
    if (!task) return;
    setSaving(true);
    setError(null);
    try {
      const { task: updated } = await updateTask(task.id, {
        title: task.title,
        order: task.order,
        points: task.points,
        statementMarkdown: task.statementMarkdown,
        language: task.language,
        starterCode: task.starterCode,
        comparisonMode: task.comparisonMode,
        floatTolerance: task.floatTolerance,
        allowPartialCredit: task.allowPartialCredit,
        tags: task.tags,
        isPublic: task.isPublic,
        aiHintEnabled: task.aiHintEnabled,
        aiHintMaxStage: task.aiHintMaxStage,
      });
      setTask((prev) => {
        const next = prev ? { ...prev, ...updated } : prev;
        if (next) savedSnapshotRef.current = taskFormKey(next);
        return next;
      });
      setTagsText(updated.tags.join(', '));
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2000);
    } catch (err) {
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

  async function handleSaveAll() {
    if (!task || savingAll) return;
    const jobs: { label: string; run: () => Promise<unknown> }[] = [];
    if (basicInfoDirty) {
      jobs.push({ label: '基本情報', run: () => saveBasicInfo() });
    }
    task.testCases.forEach((tc, i) => {
      if (!dirtyTestCaseIds.has(tc.id)) return;
      const handle = testCaseRefs.current.get(tc.id);
      if (handle) {
        jobs.push({ label: `テストケース ${i + 1}`, run: () => handle.save() });
      }
    });
    if (solutionDirty && solutionEditorRef.current) {
      const handle = solutionEditorRef.current;
      jobs.push({ label: '解答例コード', run: () => handle.save() });
    }
    if (jobs.length === 0) return;

    setSavingAll(true);
    setSaveAllError(null);
    try {
      const results = await Promise.allSettled(jobs.map((j) => j.run()));
      const failed = jobs
        .filter((_, idx) => results[idx].status === 'rejected')
        .map((j) => j.label);
      if (failed.length > 0) {
        setSaveAllError(`一部の保存に失敗しました：${failed.join('、')}`);
      } else {
        setSaveAllFlash(true);
        setTimeout(() => setSaveAllFlash(false), 2000);
      }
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

  async function handleDelete() {
    if (!task) return;
    await deleteTask(task.id);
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
  async function handleApplyAiDraft(draft: AiAssistApplyDraft) {
    if (!task) return;
    setTask((prev) =>
      prev
        ? { ...prev, statementMarkdown: draft.statementMarkdown, starterCode: draft.starterCode }
        : prev,
    );
    if (draft.testCases.length > 0) {
      const { testCases } = await bulkCreateTestCases(
        task.id,
        draft.testCases.map((tc, i) => ({ ...tc, isSample: i === 0 })),
      );
      setTask((prev) => (prev ? { ...prev, testCases } : prev));
    }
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
      let addedCasesCount = 0;
      if (includeTemplateCases && tpl.sampleCases.length > 0) {
        const { testCases } = await bulkCreateTestCases(task.id, tpl.sampleCases);
        setTask((prev) => (prev ? { ...prev, testCases } : prev));
        addedCasesCount = tpl.sampleCases.length;
      }
      setShowTemplatePicker(false);
      setTemplateMsg(
        addedCasesCount > 0
          ? `テンプレート「${tpl.name}」を適用し、テストケースひな形を ${addedCasesCount} 件追加しました。`
          : `テンプレート「${tpl.name}」を適用しました。`,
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
      task.statementMarkdown.trim() !== '' || !isUntouchedTemplate(task.starterCode ?? '');
    if (hasExisting) {
      setPendingTemplate(tpl);
    } else {
      void applyTaskTemplate(tpl);
    }
  }

  async function handleAddTestCase() {
    if (!task) return;
    const { testCase } = await createTestCase(task.id, {
      input: '',
      expectedOutput: '',
      order: task.testCases.length,
    });
    setTask((prev) => (prev ? { ...prev, testCases: [...prev.testCases, testCase] } : prev));
  }

  async function handleQuickAddBoundaryCase(label: string, sampleInput: string) {
    if (!task || boundaryBusy) return;
    setBoundaryBusy(true);
    setBoundaryFeedback(null);
    try {
      const { testCase } = await createTestCase(task.id, {
        input: sampleInput,
        expectedOutput: '',
        isSample: false,
        order: task.testCases.length,
      });
      setTask((prev) => (prev ? { ...prev, testCases: [...prev.testCases, testCase] } : prev));
      setBoundaryFeedback(`境界値「${label}」のテストケースを追加しました（期待値は空）。`);
    } catch (err) {
      setBoundaryFeedback(
        err instanceof ApiError ? err.message : '境界値テストケースの追加に失敗しました。',
      );
    } finally {
      setBoundaryBusy(false);
    }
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
    if (!task) return;
    const reordered = moveItem(task.testCases, from, to);
    if (reordered === task.testCases) return;
    setTask({ ...task, testCases: reordered.map((tc, i) => ({ ...tc, order: i })) });
    setTestCaseReorderError(null);
    try {
      await Promise.all(
        changedOrders(reordered).map(({ item, order }) => updateTestCase(item.id, { order })),
      );
    } catch (err) {
      setTestCaseReorderError(
        err instanceof ApiError ? err.message : '並び替えの保存に失敗しました。',
      );
      await load();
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
    setTask((prev) => (prev ? { ...prev, testCases: [...prev.testCases, testCase] } : prev));
  }

  async function executeRegrade() {
    if (!task) return;
    setRegrading(true);
    setRegradeMsg(null);
    try {
      const { regraded, changed, failed } = await regradeTask(task.id);
      setRegradeMsg(
        `${regraded} 件を再採点、${changed} 件で判定が変化${failed > 0 ? `（${failed} 件は失敗）` : ''}。`,
      );
    } catch (err) {
      setRegradeMsg(err instanceof ApiError ? err.message : '再採点に失敗しました。');
    } finally {
      setRegrading(false);
    }
  }

  async function handleBulkImport(cases: BulkTestCase[]) {
    if (!task) return;
    if (cases.length === 0) {
      setBulkError('テストケースを読み取れませんでした。書式を確認してください。');
      return;
    }
    setBulkBusy(true);
    setBulkError(null);
    try {
      const { testCases } = await bulkCreateTestCases(task.id, cases);
      setTask((prev) => (prev ? { ...prev, testCases } : prev));
      setShowBulk(false);
    } catch (err) {
      setBulkError(err instanceof ApiError ? err.message : '一括追加に失敗しました。');
    } finally {
      setBulkBusy(false);
    }
  }

  // Uploads one or more image files and inserts their Markdown image syntax
  // into statementMarkdown at the textarea's current cursor/selection position
  // (or at the end if the preview-only view is active). Uses a functional
  // setTask update so any edits typed while uploading are never lost.
  async function handleInsertImages(files: File[]) {
    if (!task || files.length === 0 || imageUploading) return;
    setImageUploadError(null);
    setImageUploading(true);
    const textarea = statementTextareaRef.current;
    const captureCursor = textarea !== null && statementView !== 'preview';
    const initialStart = captureCursor ? textarea.selectionStart : null;
    const initialEnd = captureCursor ? textarea.selectionEnd : null;
    try {
      const snippets: string[] = [];
      for (const file of files) {
        const { url } = await uploadTaskImage(file);
        snippets.push(`![画像](${url})`);
      }
      const snippet = snippets.join('\n');
      if (captureCursor && initialStart !== null && initialEnd !== null) {
        let nextCursorPos = initialStart + snippet.length;
        setTask((prev) => {
          if (!prev) return prev;
          const start = Math.min(initialStart, prev.statementMarkdown.length);
          const end = Math.min(Math.max(initialEnd, start), prev.statementMarkdown.length);
          nextCursorPos = start + snippet.length;
          return {
            ...prev,
            statementMarkdown:
              prev.statementMarkdown.slice(0, start) + snippet + prev.statementMarkdown.slice(end),
          };
        });
        // Wait for React to re-render the textarea with the updated value
        // before moving the cursor — setSelectionRange on the old value is a no-op.
        requestAnimationFrame(() => {
          const el = statementTextareaRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(nextCursorPos, nextCursorPos);
        });
      } else {
        setTask((prev) => {
          if (!prev) return prev;
          const sep = prev.statementMarkdown && !prev.statementMarkdown.endsWith('\n') ? '\n' : '';
          return { ...prev, statementMarkdown: `${prev.statementMarkdown}${sep}${snippet}\n` };
        });
      }
    } catch (err) {
      setImageUploadError(
        err instanceof ApiError ? err.message : '画像のアップロードに失敗しました。',
      );
    } finally {
      setImageUploading(false);
    }
  }

  function handleInsertImage(file: File) {
    void handleInsertImages([file]);
  }

  function handleStatementPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items || items.length === 0) return;
    const imageFiles: File[] = [];
    let hasUnsupportedImage = false;
    for (const item of Array.from(items)) {
      if (item.kind !== 'file') continue;
      if (ALLOWED_IMAGE_MIME_TYPES.has(item.type)) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      } else if (item.type.startsWith('image/')) {
        hasUnsupportedImage = true;
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleInsertImages(imageFiles);
    } else if (hasUnsupportedImage) {
      e.preventDefault();
      setImageUploadError('PNG / JPEG / GIF / WebP 画像のみアップロードできます。');
    }
  }

  function handleStatementDragOver(e: DragEvent<HTMLTextAreaElement>) {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!statementDragOver) setStatementDragOver(true);
  }

  function handleStatementDragLeave() {
    setStatementDragOver(false);
  }

  function handleStatementDrop(e: DragEvent<HTMLTextAreaElement>) {
    setStatementDragOver(false);
    const droppedFiles = e.dataTransfer?.files;
    if (!droppedFiles || droppedFiles.length === 0) return;
    e.preventDefault();
    const imageFiles = Array.from(droppedFiles).filter((f) =>
      ALLOWED_IMAGE_MIME_TYPES.has(f.type),
    );
    if (imageFiles.length === 0) {
      setImageUploadError('PNG / JPEG / GIF / WebP 画像のみアップロードできます。');
      return;
    }
    void handleInsertImages(imageFiles);
  }

  // Run `code` (the current reference-solution editor content) against every
  // test case and diff its stdout against the stored expected output. Java
  // goes through the server judge; the other languages run in this browser via
  // the same runner the student flow uses.
  async function runSolutionCheck(code: string) {
    if (!task) return;
    setChecking(true);
    setCheckError(null);
    setCheckRows(null);
    try {
      // Auto-save any dirty test cases before verifying so stale DB test cases
      // are never silently checked (Java reads from DB; client-side uses the
      // freshly saved rows below).
      let testCasesToRun = task.testCases;
      if (dirtyTestCaseIds.size > 0) {
        const dirtyEntries = task.testCases
          .map((tc, i) => ({
            tc,
            label: `テストケース ${i + 1}`,
            handle: testCaseRefs.current.get(tc.id),
          }))
          .filter((entry) => dirtyTestCaseIds.has(entry.tc.id) && entry.handle);
        const results = await Promise.allSettled(dirtyEntries.map((e) => e.handle!.save()));
        const failedLabels: string[] = [];
        const updatedById = new Map<string, TestCase>();
        results.forEach((res, idx) => {
          if (res.status === 'rejected') {
            failedLabels.push(dirtyEntries[idx].label);
          } else if (res.value) {
            updatedById.set(res.value.id, res.value);
          }
        });
        if (failedLabels.length > 0) {
          setCheckError(
            `未保存のテストケースの保存に失敗したため検証を中止しました：${failedLabels.join('、')}`,
          );
          return;
        }
        if (updatedById.size > 0) {
          testCasesToRun = task.testCases.map((tc) => updatedById.get(tc.id) ?? tc);
        }
      }

      const run = isServerExec(task.language)
        ? await checkSolution(task.id, code)
        : await runClientSide(
            task.language,
            code,
            testCasesToRun.map((tc) => ({ id: tc.id, input: tc.input })),
            () => {},
          );
      if (run.compileFailed) {
        setCheckError(run.compileStderr || 'コンパイル／構文エラーが発生しました。');
        return;
      }
      setCheckRows(
        testCasesToRun.map((tc, i) => {
          const outcome = run.outcomes.find((o) => o.testCaseId === tc.id);
          if (!outcome) {
            return {
              testCaseId: tc.id,
              label: `テストケース ${i + 1}`,
              isSample: tc.isSample,
              expected: tc.expectedOutput,
              actual: null,
              status: 'missing',
            };
          }
          if (outcome.stage !== 'success') {
            return {
              testCaseId: tc.id,
              label: `テストケース ${i + 1}`,
              isSample: tc.isSample,
              expected: tc.expectedOutput,
              actual: outcome.stdout,
              status: outcome.stage === 'tle' || outcome.stage === 'mle' ? 'timeout' : 'error',
              timeMs: outcome.timeMs,
            };
          }
          const status: SolutionCheckStatus = compareOutput(
            tc.expectedOutput,
            outcome.stdout,
            { mode: task.comparisonMode, floatTolerance: task.floatTolerance },
          )
            ? 'match'
            : 'mismatch';
          return {
            testCaseId: tc.id,
            label: `テストケース ${i + 1}`,
            isSample: tc.isSample,
            expected: tc.expectedOutput,
            actual: outcome.stdout,
            status,
            timeMs: outcome.timeMs,
          };
        }),
      );
    } catch (err) {
      setCheckError(err instanceof ApiError ? err.message : '検証の実行に失敗しました。');
    } finally {
      setChecking(false);
    }
  }

  // "実際の出力を期待値にする" — persist the produced stdout as this test
  // case's expected output.
  async function applyActualAsExpected(testCaseId: string, actual: string) {
    try {
      const { testCase: updated } = await updateTestCase(testCaseId, { expectedOutput: actual });
      setTask((prev) =>
        prev
          ? { ...prev, testCases: prev.testCases.map((t) => (t.id === updated.id ? updated : t)) }
          : prev,
      );
      setCheckRows((prev) =>
        prev
          ? prev.map((r) =>
              r.testCaseId === testCaseId ? { ...r, expected: actual, status: 'match' } : r,
            )
          : prev,
      );
    } catch (err) {
      setCheckError(err instanceof ApiError ? err.message : '期待値の更新に失敗しました。');
    }
  }

  // Bulk-apply actual outputs as expectedOutput for multiple mismatched cases.
  async function applyBulkActualAsExpected(targets: { testCaseId: string; actual: string }[]) {
    if (targets.length === 0 || applyingBulk) return;
    setApplyingBulk(true);
    setCheckError(null);
    try {
      const results = await Promise.allSettled(
        targets.map((t) => updateTestCase(t.testCaseId, { expectedOutput: t.actual })),
      );
      const updatedById = new Map<string, TestCase>();
      let failedCount = 0;
      for (const res of results) {
        if (res.status === 'fulfilled') {
          updatedById.set(res.value.testCase.id, res.value.testCase);
        } else {
          failedCount += 1;
        }
      }
      if (updatedById.size > 0) {
        setTask((prev) =>
          prev
            ? {
                ...prev,
                testCases: prev.testCases.map((t) => updatedById.get(t.id) ?? t),
              }
            : prev,
        );
        setCheckRows((prev) =>
          prev
            ? prev.map((r) => {
                const updated = updatedById.get(r.testCaseId);
                return updated
                  ? { ...r, expected: updated.expectedOutput, status: 'match' }
                  : r;
              })
            : prev,
        );
      }
      if (failedCount > 0) {
        setCheckError(`${failedCount} 件の期待値更新に失敗しました。`);
      }
    } finally {
      setApplyingBulk(false);
    }
  }

  const basicInfoDirty = task ? taskFormKey(task) !== savedSnapshotRef.current : false;
  // Per-test time/memory limits only apply to Java: the other languages run
  // with fixed limits equal to the browser's (judge/runner/shared/limits.js),
  // in the browser preview and on the judge alike.
  const showTestCaseLimits = task ? task.language === 'JAVA' : false;
  const anyDirty = basicInfoDirty || dirtyTestCaseIds.size > 0 || solutionDirty;
  useUnsavedGuard(anyDirty);

  useEffect(() => {
    if (!anyDirty) setSaveAllError(null);
  }, [anyDirty]);

  const unsavedSections: string[] = [];
  if (basicInfoDirty) unsavedSections.push('基本情報');
  if (dirtyTestCaseIds.size > 0) unsavedSections.push(`テストケース（${dirtyTestCaseIds.size}件）`);
  if (solutionDirty) unsavedSections.push('解答例コード');

  if (loading) {
    return <PageSkeleton />;
  }

  if (!task) {
    return (
      <main id="main-content" tabIndex={-1} className="min-h-screen bg-mp-bg p-6 text-mp-red outline-none">
        <p role="alert">{error ?? '問題が見つかりません。'}</p>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-mp-bg p-6 text-mp-fg">
      <BackHeader
        to={`/teacher/exams/${examId}`}
        label="試験詳細に戻る"
        beforeNavigate={confirmLeaveIfDirty(anyDirty)}
      />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold">{task.title || '問題編集'}</h1>
        <button
          type="button"
          onClick={async () => {
            if (await confirmLeaveIfDirty(anyDirty)()) {
              navigate(`/teacher/tasks/${task.id}/preview`);
            }
          }}
          className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold text-mp-cyan hover:bg-mp-surface-hover"
        >
          生徒画面でプレビュー
        </button>
      </div>

      {/* This page has 3 independently-saved sections (below); this banner is
          the one place that shows every unsaved one at once, so a save click
          in one section is never mistaken for saving another. */}
      {(unsavedSections.length > 0 || saveAllError || saveAllFlash) && (
        <div
          className={`sticky top-0 z-20 mb-4 rounded border bg-mp-bg px-3 py-2 text-sm shadow-sm ${
            unsavedSections.length > 0 || saveAllError ? 'border-mp-orange' : 'border-mp-green'
          }`}
        >
          {unsavedSections.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-mp-orange">
                ● 未保存の変更があります： {unsavedSections.join('、')}
              </span>
              <button
                type="button"
                onClick={() => void handleSaveAll()}
                disabled={savingAll}
                title="すべての未保存セクションを一括保存します (Ctrl+S / Cmd+S)"
                className="rounded bg-mp-cyan px-3 py-1 text-xs font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
              >
                {savingAll ? 'すべて保存中...' : 'すべて保存'}
              </button>
            </div>
          ) : saveAllFlash ? (
            <span className="font-bold text-mp-green">✓ すべての変更を保存しました</span>
          ) : null}
          {saveAllError && <p className="mt-1 text-xs text-mp-red">{saveAllError}</p>}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="mb-6 rounded-lg border border-mp-border bg-mp-surface p-4"
      >
        <h2 className="mb-3 text-sm font-bold text-mp-muted">
          基本情報（タイトル・配点・言語・問題文・初期テンプレート）
        </h2>

        <label className="mb-1 block text-sm text-mp-muted" htmlFor="task-title">
          タイトル
        </label>
        <input
          id="task-title"
          className={`mb-3 ${inputClass}`}
          value={task.title}
          onChange={(e) => setTask({ ...task, title: e.target.value })}
          required
        />

        <div className="mb-3 flex gap-4">
          <div>
            <label className="mb-1 block text-sm text-mp-muted" htmlFor="task-order">
              表示順
            </label>
            <input
              id="task-order"
              type="number"
              className={`w-24 ${inputClass}`}
              value={task.order}
              onChange={(e) => setTask({ ...task, order: Number(e.target.value) })}
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-mp-muted" htmlFor="task-points">
              配点
            </label>
            <input
              id="task-points"
              type="number"
              min={0}
              className={`w-24 ${inputClass}`}
              value={task.points}
              onChange={(e) => setTask({ ...task, points: Number(e.target.value) })}
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-mp-muted" htmlFor="task-language">
              解答言語
            </label>
            <select
              id="task-language"
              className={inputClass}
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
        </div>
        <p className="mb-3 text-xs text-mp-muted">
          生徒はこの問題をここで指定した言語のみで解答します（生徒側に言語の選択肢はありません）。
        </p>

        <div className="mb-3 flex flex-wrap items-end gap-4">
          <div>
            <label className="mb-1 block text-sm text-mp-muted" htmlFor="task-comparison">
              出力の比較方法
            </label>
            <select
              id="task-comparison"
              className={inputClass}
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
              <label className="mb-1 block text-sm text-mp-muted" htmlFor="task-float-tol">
                許容誤差
              </label>
              <input
                id="task-float-tol"
                type="number"
                step="any"
                min={0}
                className={`w-32 ${inputClass}`}
                value={task.floatTolerance}
                onChange={(e) =>
                  setTask({ ...task, floatTolerance: Math.max(0, Number(e.target.value)) })
                }
              />
            </div>
          )}
          <div>
            <label className="mb-1 flex items-center gap-2 text-sm text-mp-muted">
              <input
                type="checkbox"
                checked={task.allowPartialCredit}
                onChange={(e) => setTask({ ...task, allowPartialCredit: e.target.checked })}
              />
              部分点を認める
            </label>
            <p className="text-xs text-mp-muted">
              通過したテストケース数に比例した点数（四捨五入）。既定は全テストAC以外0点。
            </p>
          </div>
          <div>
            <label className="mb-1 flex items-center gap-2 text-sm text-mp-muted">
              <input
                type="checkbox"
                checked={task.aiHintEnabled}
                onChange={(e) => setTask({ ...task, aiHintEnabled: e.target.checked })}
              />
              AIヒントを許可する（演習モード）
              <HelpPopover text={AI_HINT_ENABLED_HELP_TEXT} />
            </label>
            {task.aiHintEnabled && (
              <div className="mt-2">
                <label
                  className="mb-1 flex items-center text-sm text-mp-muted"
                  htmlFor="task-ai-hint-max-stage"
                >
                  公開する最大段階
                  <HelpPopover text={AI_HINT_MAX_STAGE_HELP_TEXT} />
                </label>
                <select
                  id="task-ai-hint-max-stage"
                  className="rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
                  value={task.aiHintMaxStage}
                  onChange={(e) =>
                    setTask({ ...task, aiHintMaxStage: Number(e.target.value) })
                  }
                >
                  <option value={1}>ヒント1まで（着眼点のみ）</option>
                  <option value={2}>ヒント2まで（疑わしい箇所まで）</option>
                  <option value={3}>ヒント3まで（修正方針まで）</option>
                </select>
              </div>
            )}
          </div>
        </div>

        <div className="mb-3 flex flex-wrap items-end gap-4">
          <div className="min-w-64 flex-1">
            <label className="mb-1 block text-sm text-mp-muted" htmlFor="task-tags">
              タグ（カンマ区切り）
            </label>
            <input
              id="task-tags"
              type="text"
              list="task-bank-tag-suggestions"
              className={inputClass}
              value={tagsText}
              placeholder="例: 再帰, 文字列"
              onChange={(e) => {
                setTagsText(e.target.value);
                setTask({ ...task, tags: parseTagsInput(e.target.value) });
              }}
            />
            <datalist id="task-bank-tag-suggestions">
              {bankTags.map((tag) => (
                <option key={tag} value={tag} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 flex items-center gap-2 text-sm text-mp-muted">
              <input
                type="checkbox"
                checked={task.isPublic}
                onChange={(e) => setTask({ ...task, isPublic: e.target.checked })}
              />
              問題バンクで公開する
            </label>
            <p className="text-xs text-mp-muted">
              オンにすると他の教師の問題バンク検索にも表示されます（既定は自分だけに表示）。
            </p>
          </div>
        </div>

        {aiAssistEnabled ? (
          <Suspense fallback={<p className="mb-3 text-xs text-mp-muted">読み込み中...</p>}>
            <AiAssistPanel
              taskId={task.id}
              language={task.language}
              hasExistingContent={
                task.statementMarkdown.trim() !== '' || !isUntouchedTemplate(task.starterCode ?? '')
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
        ) : (
          <p className="mb-3 text-xs text-mp-muted">
            AI作問サポートは無効です。⚙️メニューから有効にできます。
          </p>
        )}

        <div className="mb-3 rounded border border-mp-border bg-mp-bg p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-mp-muted">
              定型テンプレートを適用（AI不要・{LANGUAGE_LABEL[task.language]}）
            </span>
            {task.statementMarkdown.trim() !== '' && (
              <button
                type="button"
                onClick={() => setShowTemplatePicker((v) => !v)}
                aria-expanded={showTemplatePicker}
                className="rounded border border-mp-border bg-mp-surface px-2.5 py-1 text-xs font-semibold hover:bg-mp-surface-hover"
              >
                {showTemplatePicker ? 'テンプレート一覧を閉じる' : '定型テンプレートを適用'}
              </button>
            )}
          </div>

          {(task.statementMarkdown.trim() === '' || showTemplatePicker) && (
            <div className="mt-2">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-mp-muted">
                  問題文の骨子（【問題】【入力形式】【出力形式】【制約】）と {LANGUAGE_LABEL[task.language]} の入力読み取り済み初期コードを即時挿入します。
                </p>
                <label className="flex items-center gap-1.5 text-xs text-mp-muted">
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
                    className="rounded border border-mp-border bg-mp-surface p-2.5 text-left transition-colors hover:border-mp-cyan hover:bg-mp-surface-hover disabled:opacity-50"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-mp-fg">{tpl.name}</span>
                      {tpl.comparisonMode === 'FLOAT' && (
                        <span className="rounded bg-mp-cyan/15 px-1.5 py-0.5 text-[10px] font-semibold text-mp-cyan">
                          FLOAT
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-mp-muted">{tpl.description}</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {templateMsg && (
            <p className="mt-2 text-xs font-semibold text-mp-green" role="status" aria-live="polite">
              {templateMsg}
            </p>
          )}
          {templateError && (
            <p className="mt-2 text-xs text-mp-red" role="alert">
              {templateError}
            </p>
          )}
        </div>

        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <label className="block text-sm text-mp-muted" htmlFor="task-statement">
            問題文（Markdown）
          </label>
          <div className="flex items-center gap-2">
            <label className="cursor-pointer rounded border border-mp-border bg-mp-surface px-2 py-0.5 text-xs font-semibold hover:bg-mp-surface-hover focus-within:outline-2 focus-within:outline-mp-cyan focus-within:outline-offset-2">
              {imageUploading ? 'アップロード中...' : '画像を挿入'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="sr-only"
                disabled={imageUploading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) handleInsertImage(file);
                }}
              />
            </label>
            <div
              role="group"
              aria-label="問題文の表示モード"
              className="flex overflow-hidden rounded border border-mp-border text-xs"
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
                      ? 'bg-mp-cyan text-mp-btn-fg'
                      : 'bg-mp-surface text-mp-muted hover:bg-mp-surface-hover'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
        {imageUploading && (
          <p className="mb-1 text-xs font-semibold text-mp-cyan" role="status" aria-live="polite">
            画像をアップロード中...
          </p>
        )}
        {imageUploadError && (
          <p className="mb-1 text-xs text-mp-red" role="alert">
            {imageUploadError}
          </p>
        )}
        {statementView === 'preview' ? (
          <div className="markdown-body mb-3 rounded border border-mp-border bg-mp-bg p-3">
            <MarkdownBody headingOffset={2}>{task.statementMarkdown}</MarkdownBody>
          </div>
        ) : statementView === 'split' ? (
          <div className="mb-3 grid grid-cols-1 gap-2 md:grid-cols-2">
            <textarea
              id="task-statement"
              ref={statementTextareaRef}
              rows={16}
              className={`${codeClass}${statementDragOver ? ' border-mp-cyan ring-2 ring-mp-cyan/40' : ''}`}
              value={task.statementMarkdown}
              onChange={(e) => setTask({ ...task, statementMarkdown: e.target.value })}
              onPaste={handleStatementPaste}
              onDragOver={handleStatementDragOver}
              onDragLeave={handleStatementDragLeave}
              onDrop={handleStatementDrop}
            />
            <div className="markdown-body max-h-[26rem] overflow-y-auto rounded border border-mp-border bg-mp-bg p-3">
              <MarkdownBody headingOffset={2}>{task.statementMarkdown}</MarkdownBody>
            </div>
          </div>
        ) : (
          <textarea
            ref={statementTextareaRef}
            id="task-statement"
            rows={14}
            className={`mb-3 ${codeClass}${statementDragOver ? ' border-mp-cyan ring-2 ring-mp-cyan/40' : ''}`}
            value={task.statementMarkdown}
            onChange={(e) => setTask({ ...task, statementMarkdown: e.target.value })}
            onPaste={handleStatementPaste}
            onDragOver={handleStatementDragOver}
            onDragLeave={handleStatementDragLeave}
            onDrop={handleStatementDrop}
          />
        )}
        <p className="mb-3 -mt-2 text-xs text-mp-muted">
          画像はクリップボードからの貼り付け（Ctrl+V / Cmd+V）やドラッグ＆ドロップでも挿入できます（PNG / JPEG / GIF / WebP）。
        </p>

        <label className="mb-1 block text-sm text-mp-muted">
          初期テンプレートコード（{LANGUAGE_LABEL[task.language]}）
        </label>
        <div className="mb-3">
          <CodeEditor
            value={task.starterCode ?? ''}
            onChange={(v) => setTask({ ...task, starterCode: v })}
            language={MONACO_LANGUAGE[task.language]}
            height={220}
            onCmdS={() => saveAllRef.current()}
          />
        </div>

        {error && <p className="mb-3 text-sm text-mp-red">{error}</p>}
        {exportError && <p className="mb-3 text-sm text-mp-red">{exportError}</p>}

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {basicInfoDirty ? (
              <span className="text-xs font-bold text-mp-orange">● 未保存</span>
            ) : savedFlash ? (
              <span className="text-xs font-bold text-mp-green">保存しました</span>
            ) : null}
            <button
              type="submit"
              disabled={saving || !basicInfoDirty}
              className="rounded bg-mp-cyan px-4 py-2 font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
            >
              {saving ? '保存中...' : '基本情報を保存'}
            </button>
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting}
              className="rounded border border-mp-border bg-mp-surface px-4 py-2 font-bold hover:bg-mp-surface-hover disabled:opacity-50"
            >
              {exporting ? 'エクスポート中...' : 'エクスポート'}
            </button>
          </div>
          <button
            type="button"
            onClick={() => setDeleteConfirmOpen(true)}
            className="rounded border border-mp-red/50 px-3 py-1.5 text-sm text-mp-red hover:bg-mp-red hover:text-mp-btn-fg"
          >
            問題を削除
          </button>
        </div>
      </form>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="問題を削除"
        message={`「${task.title}」を削除します。この操作は取り消せません。よろしいですか？`}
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
        message="この問題の既存の提出をすべて、現在のテストケース・比較設定で再採点します。提出の判定・得点が上書きされます。よろしいですか？"
        confirmLabel="再採点する"
        onConfirm={() => {
          setRegradeConfirmOpen(false);
          void executeRegrade();
        }}
        onCancel={() => setRegradeConfirmOpen(false)}
      />

      <ConfirmDialog
        open={pendingTemplate !== null}
        title="定型テンプレートを適用"
        message={
          pendingTemplate
            ? `テンプレート「${pendingTemplate.name}」を適用すると、現在の問題文・初期テンプレートコード・出力比較設定が上書きされます。よろしいですか？`
            : ''
        }
        confirmLabel="上書きして適用"
        onConfirm={() => {
          const tpl = pendingTemplate;
          setPendingTemplate(null);
          if (tpl) void applyTaskTemplate(tpl);
        }}
        onCancel={() => setPendingTemplate(null)}
      />

      <div className="mb-6">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold">テストケース</h2>
            <p className="text-xs text-mp-muted">
              各行は「このテストケースを保存」で個別に保存されます（基本情報とは別）。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <BoundaryChecklistPopover
              busy={boundaryBusy}
              onAddCase={handleQuickAddBoundaryCase}
              onInsertBulk={handleInsertBoundaryToBulk}
            />
            <button
              type="button"
              onClick={() => setRegradeConfirmOpen(true)}
              disabled={regrading}
              className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover disabled:opacity-50"
              title="現在のテストケース・比較設定で既存の提出を judge で再採点します（全言語。judge が必要）"
            >
              {regrading ? '再採点中...' : '既存の提出を再採点'}
            </button>
            <button
              onClick={() => setShowBulk((v) => !v)}
              className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover"
            >
              {showBulk ? '一括追加を閉じる' : '一括追加'}
            </button>
            <button
              onClick={handleAddTestCase}
              className="rounded bg-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90"
            >
              + テストケースを追加
            </button>
          </div>
        </div>
        {boundaryFeedback && (
          <p className="mb-2 text-xs text-mp-cyan" role="status" aria-live="polite">
            {boundaryFeedback}
          </p>
        )}
        {regradeMsg && <p className="mb-2 text-sm text-mp-cyan">{regradeMsg}</p>}
        {testCaseReorderError && (
          <p className="mb-2 text-sm text-mp-red">{testCaseReorderError}</p>
        )}

        {showBulk && (
          <BulkTestCasePanel
            busy={bulkBusy}
            error={bulkError}
            existingCases={task.testCases}
            taskTitle={task.title}
            insertSnippet={bulkInsertSnippet}
            onImport={handleBulkImport}
          />
        )}

        <div className="space-y-3">
          {task.testCases.map((tc, i) => (
            <div
              // Include expectedOutput in the key so a value written by
              // "実際の出力を期待値にする" remounts the row with fresh field state.
              key={`${tc.id}@${tc.expectedOutput}`}
              draggable
              onDragStart={() => setTcDragIndex(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (tcDragIndex !== null) reorderTestCases(tcDragIndex, i);
                setTcDragIndex(null);
              }}
              onDragEnd={() => setTcDragIndex(null)}
              className={tcDragIndex === i ? 'opacity-50' : ''}
            >
              <div className="mb-1 flex items-center gap-2 text-xs text-mp-muted">
                <span
                  aria-hidden="true"
                  className="cursor-grab select-none active:cursor-grabbing"
                  title="ドラッグして並び替え"
                >
                  ⠿
                </span>
                <button
                  type="button"
                  onClick={() => reorderTestCases(i, i - 1)}
                  disabled={i === 0}
                  aria-label={`テストケース ${i + 1} を上に移動`}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-mp-border bg-mp-surface leading-none hover:bg-mp-surface-hover hover:text-mp-fg disabled:opacity-30"
                >
                  ▲
                </button>
                <button
                  type="button"
                  onClick={() => reorderTestCases(i, i + 1)}
                  disabled={i === task.testCases.length - 1}
                  aria-label={`テストケース ${i + 1} を下に移動`}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded border border-mp-border bg-mp-surface leading-none hover:bg-mp-surface-hover hover:text-mp-fg disabled:opacity-30"
                >
                  ▼
                </button>
                <span>テストケース {i + 1}</span>
              </div>
              <TestCaseRow
                ref={(handle) => {
                  if (handle) testCaseRefs.current.set(tc.id, handle);
                  else testCaseRefs.current.delete(tc.id);
                }}
                testCase={tc}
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
                onDeleted={(id) =>
                  setTask((prev) =>
                    prev ? { ...prev, testCases: prev.testCases.filter((t) => t.id !== id) } : prev,
                  )
                }
                onDuplicate={handleDuplicateTestCase}
                onDirtyChange={(dirty) => handleTestCaseDirtyChange(tc.id, dirty)}
                showLimits={showTestCaseLimits}
              />
            </div>
          ))}
        </div>
      </div>

      <SolutionEditor
        ref={solutionEditorRef}
        key={`${task.id}-${task.language}-${aiApplyCounter}`}
        taskId={task.id}
        language={task.language}
        starterCode={task.starterCode ?? ''}
        initialCode={aiSolutionOverride ?? findSolution(task, task.language)}
        initialSavedCode={findSolution(task, task.language)}
        canCheck={task.testCases.length > 0}
        checking={checking}
        dirtyTestCaseCount={dirtyTestCaseIds.size}
        onRunCheck={runSolutionCheck}
        onDirtyChange={setSolutionDirty}
        onCmdS={() => saveAllRef.current()}
      />

      {(checkRows || checkError) && (
        <SolutionCheckPanel
          rows={checkRows}
          error={checkError}
          applyingBulk={applyingBulk}
          onApply={applyActualAsExpected}
          onApplyBulk={applyBulkActualAsExpected}
          onDismiss={() => {
            setCheckRows(null);
            setCheckError(null);
          }}
        />
      )}
      </main>
    </div>
  );
}

interface BoundaryChecklistItem {
  id: string;
  label: string;
  hint: string;
  sampleInput: string;
}

const BOUNDARY_CHECKLIST_ITEMS: readonly BoundaryChecklistItem[] = [
  {
    id: 'zero',
    label: '0（ゼロ）',
    hint: 'ゼロ除算・符号判定・初期値 0 の抜け漏れ確認',
    sampleInput: '0',
  },
  {
    id: 'negative',
    label: '負数',
    hint: '負の入力・負の剰余・絶対値処理の確認',
    sampleInput: '-1',
  },
  {
    id: 'minmax',
    label: '最小・最大値',
    hint: '制約の下限・上限、オーバーフローやループ端の確認',
    sampleInput: '10000',
  },
  {
    id: 'single',
    label: '単一要素',
    hint: 'N = 1 の配列や1文字文字列でループが正しく動くか確認',
    sampleInput: '1\n0',
  },
  {
    id: 'whitespace',
    label: '空行・末尾空白',
    hint: '行末スペースや余分な改行による読み取り・比較ズレの確認',
    sampleInput: 'hello   ',
  },
  {
    id: 'float',
    label: '浮動小数点誤差',
    hint: '割り切れない小数（1/3 など）と誤差許容（FLOAT）の確認',
    sampleInput: '1 3',
  },
];

function BoundaryChecklistPopover({
  busy,
  onAddCase,
  onInsertBulk,
}: {
  busy: boolean;
  onAddCase: (label: string, sampleInput: string) => void;
  onInsertBulk: (label: string, sampleInput: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const popoverId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={popoverId}
        className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover"
      >
        境界値チェックリスト
      </button>
      {open && (
        <div
          id={popoverId}
          role="region"
          aria-label="境界値チェックリスト"
          className="absolute right-0 top-full z-30 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-mp-border bg-mp-surface p-3 text-xs text-mp-fg shadow-xl sm:w-96"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="font-bold text-mp-fg">境界値チェックリスト</span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
              className="text-xs text-mp-cyan hover:underline"
            >
              閉じる
            </button>
          </div>
          <p className="mb-2 text-mp-muted">
            抜け漏れやすい代表的な境界条件です。1クリックで入力ひな形をテストケースや一括追加欄へ挿入できます。
          </p>
          <ul className="space-y-2">
            {BOUNDARY_CHECKLIST_ITEMS.map((item) => (
              <li
                key={item.id}
                className="rounded border border-mp-border bg-mp-bg p-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-bold text-mp-fg">{item.label}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onAddCase(item.label, item.sampleInput)}
                      className="rounded border border-mp-border bg-mp-surface px-1.5 py-0.5 text-[11px] font-semibold hover:bg-mp-surface-hover disabled:opacity-50"
                    >
                      + ケース追加
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onInsertBulk(item.label, item.sampleInput);
                        setOpen(false);
                      }}
                      className="rounded border border-mp-border bg-mp-surface px-1.5 py-0.5 text-[11px] font-semibold text-mp-cyan hover:bg-mp-surface-hover"
                    >
                      一括欄へ挿入
                    </button>
                  </div>
                </div>
                <p className="mt-0.5 text-[11px] text-mp-muted">{item.hint}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

type BulkFormat = 'standard' | 'csv' | 'json';

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function BulkTestCasePanel({
  busy,
  error,
  existingCases,
  taskTitle,
  insertSnippet,
  onImport,
}: {
  busy: boolean;
  error: string | null;
  existingCases: TestCase[];
  taskTitle: string;
  insertSnippet?: { seq: number; text: string } | null;
  onImport: (cases: BulkTestCase[]) => void;
}) {
  const [format, setFormat] = useState<BulkFormat>('standard');
  const [text, setText] = useState('');
  const lastSnippetSeqRef = useRef(0);

  useEffect(() => {
    if (!insertSnippet || insertSnippet.seq === lastSnippetSeqRef.current) return;
    lastSnippetSeqRef.current = insertSnippet.seq;
    setFormat('standard');
    setText((prev) =>
      prev.trim() === '' ? insertSnippet.text : `${prev.trimEnd()}\n===\n${insertSnippet.text}`,
    );
  }, [insertSnippet]);

  const placeholderByFormat: Record<BulkFormat, string> = {
    standard: `3\n---\n6\n===\n@sample\n10\n---\n20`,
    csv: `input,expectedOutput,isSample\n1 2,3,true\n10 20,30,false`,
    json: `[\n  { "input": "1 2", "expectedOutput": "3", "isSample": true },\n  { "input": "10 20", "expectedOutput": "30", "isSample": false }\n]`,
  };
  const inputOnlyExample = `@sample\n3\n===\n10\n===\n0`;

  let parsedCases: BulkTestCase[] = [];
  let parseError: string | null = null;
  if (text.trim() !== '') {
    try {
      if (format === 'standard') parsedCases = parseBulkCases(text);
      else if (format === 'csv') parsedCases = parseCsvTsvCases(text);
      else parsedCases = parseJsonCases(text);
    } catch (err) {
      parseError = err instanceof Error ? err.message : '書式を解析できませんでした。';
    }
  }
  const sampleCount = parsedCases.filter((c) => c.isSample).length;
  const previewRows = parsedCases.slice(0, 5);
  const safeBaseName = (taskTitle.trim() || 'test-cases').replace(/[\\/:*?"<>|]/g, '_');

  function handleExportJson() {
    const content = exportCasesToJson(existingCases);
    downloadTextFile(`${safeBaseName}-testcases.json`, content, 'application/json;charset=utf-8');
  }

  function handleExportCsv() {
    // Prepend UTF-8 BOM so Excel opens Japanese text without mojibake.
    const content = `\uFEFF${exportCasesToCsv(existingCases)}`;
    downloadTextFile(`${safeBaseName}-testcases.csv`, content, 'text/csv;charset=utf-8');
  }

  return (
    <div className="mb-3 rounded-lg border border-mp-border bg-mp-surface p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="一括追加の入力形式"
          className="flex overflow-hidden rounded border border-mp-border text-xs"
        >
          {(
            [
              ['standard', '標準書式'],
              ['csv', 'CSV・TSV'],
              ['json', 'JSON'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={format === value}
              onClick={() => setFormat(value)}
              className={`px-2.5 py-1 font-semibold ${
                format === value
                  ? 'bg-mp-cyan text-mp-btn-fg'
                  : 'bg-mp-bg text-mp-muted hover:bg-mp-surface-hover'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportJson}
            disabled={existingCases.length === 0}
            className="rounded border border-mp-border bg-mp-bg px-2.5 py-1 text-xs font-semibold hover:bg-mp-surface-hover disabled:opacity-50"
          >
            テストケースをエクスポート（JSON）
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={existingCases.length === 0}
            className="rounded border border-mp-border bg-mp-bg px-2.5 py-1 text-xs font-semibold hover:bg-mp-surface-hover disabled:opacity-50"
          >
            テストケースをエクスポート（CSV）
          </button>
        </div>
      </div>

      {format === 'standard' ? (
        <>
          <p className="mb-1 text-xs text-mp-muted">
            複数のテストケースをまとめて追加します。ケースの区切りは <code>===</code> だけの行、
            入力と期待される出力の区切りは <code>---</code> だけの行。ケースの1行目を{' '}
            <code>@sample</code> にするとサンプル扱いになります。既存のテストケースの後ろに追加されます。
          </p>
          <p className="mb-2 text-xs text-mp-muted">
            ヒント：<code>---</code> と期待される出力を省略して<strong>入力のみ</strong>を追加し、下の「解答例でテストケースを検証」→「期待値が空のケースのみ反映」で期待値を自動生成できます。
          </p>
        </>
      ) : format === 'csv' ? (
        <p className="mb-2 text-xs text-mp-muted">
          スプレッドシートからの貼り付け（TSV）または CSV を読み込めます。列順は{' '}
          <code>input, expectedOutput, isSample</code>（ヘッダー行は任意）。複数行の値はダブルクォートで囲めます。
        </p>
      ) : (
        <p className="mb-2 text-xs text-mp-muted">
          <code>{`[{ "input": "...", "expectedOutput": "...", "isSample": true }]`}</code> 形式の JSON
          配列（または <code>testCases</code> 配列を含むオブジェクト）を読み込めます。
        </p>
      )}

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <FileLoadButton
          accept=".txt,.csv,.tsv,.json,text/plain,text/csv,application/json"
          onLoaded={(loaded) => setText(loaded)}
        />
        {format === 'standard' && (
          <button
            type="button"
            onClick={() => setText(inputOnlyExample)}
            className="rounded border border-mp-border bg-mp-bg px-2.5 py-1 text-xs hover:bg-mp-surface-hover"
          >
            入力のみの書式例を挿入
          </button>
        )}
      </div>
      <textarea
        rows={8}
        aria-label="一括追加するテストケースの内容"
        className={codeClass}
        placeholder={placeholderByFormat[format]}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />

      {parseError && (
        <p role="alert" className="mt-1 text-xs text-mp-red">
          {parseError}
        </p>
      )}

      {!parseError && text.trim() !== '' && (
        <div className="mt-2 rounded border border-mp-border bg-mp-bg p-2.5 text-xs">
          <p className="mb-1.5 font-semibold text-mp-fg" role="status" aria-live="polite">
            {parsedCases.length}件を認識（うちサンプル {sampleCount}件）
          </p>
          {previewRows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left font-mono text-xs">
                <caption className="sr-only">一括追加のプレビュー（先頭5件）</caption>
                <thead>
                  <tr className="border-b border-mp-border text-mp-muted">
                    <th scope="col" className="py-1 pr-2">#</th>
                    <th scope="col" className="py-1 pr-2">種別</th>
                    <th scope="col" className="py-1 pr-2">入力</th>
                    <th scope="col" className="py-1">期待される出力</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((c, idx) => (
                    <tr key={idx} className="border-b border-mp-border/50 align-top">
                      <td className="py-1 pr-2 text-mp-muted">{idx + 1}</td>
                      <td className="py-1 pr-2 font-sans">
                        {c.isSample ? (
                          <span className="rounded bg-mp-cyan/15 px-1.5 py-0.5 text-mp-cyan">
                            サンプル
                          </span>
                        ) : (
                          <span className="rounded bg-mp-surface px-1.5 py-0.5 text-mp-muted">
                            非公開
                          </span>
                        )}
                      </td>
                      <td className="max-w-xs py-1 pr-2">
                        <pre className="whitespace-pre-wrap break-words">{c.input || '(空)'}</pre>
                      </td>
                      <td className="max-w-xs py-1">
                        <pre className="whitespace-pre-wrap break-words">
                          {c.expectedOutput || '(空)'}
                        </pre>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {parsedCases.length > previewRows.length && (
                <p className="mt-1 text-mp-muted">
                  …他 {parsedCases.length - previewRows.length}件
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-1 text-sm text-mp-red">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => onImport(parsedCases)}
        disabled={busy || Boolean(parseError) || parsedCases.length === 0}
        className="mt-2 rounded bg-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
      >
        {busy ? '追加中...' : `この内容で追加（${parsedCases.length}件）`}
      </button>
    </div>
  );
}

function SolutionCheckPanel({
  rows,
  error,
  applyingBulk,
  onApply,
  onApplyBulk,
  onDismiss,
}: {
  rows: SolutionCheckRow[] | null;
  error: string | null;
  applyingBulk: boolean;
  onApply: (testCaseId: string, actual: string) => void;
  onApplyBulk: (targets: { testCaseId: string; actual: string }[]) => void;
  onDismiss: () => void;
}) {
  const STATUS_META: Record<SolutionCheckStatus, { label: string; cls: string }> = {
    match: { label: '一致', cls: 'text-mp-green' },
    mismatch: { label: '不一致', cls: 'text-mp-red' },
    error: { label: '実行時エラー', cls: 'text-mp-yellow' },
    timeout: { label: '時間／メモリ超過', cls: 'text-mp-orange' },
    missing: { label: '出力なし', cls: 'text-mp-muted' },
  };
  const mismatchCount = rows?.filter((r) => r.status !== 'match').length ?? 0;
  const mismatchTargets = (rows ?? [])
    .filter((r): r is SolutionCheckRow & { actual: string } => r.status === 'mismatch' && r.actual !== null)
    .map((r) => ({ testCaseId: r.testCaseId, actual: r.actual }));
  const emptyExpectedTargets = (rows ?? [])
    .filter(
      (r): r is SolutionCheckRow & { actual: string } =>
        r.status === 'mismatch' && r.actual !== null && r.expected.trim() === '',
    )
    .map((r) => ({ testCaseId: r.testCaseId, actual: r.actual }));

  return (
    <div className="mb-6 rounded-lg border border-mp-border bg-mp-surface p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-bold text-mp-muted">解答例の検証結果</h3>
        <button
          onClick={onDismiss}
          className="text-xs font-semibold text-mp-cyan hover:underline"
        >
          閉じる
        </button>
      </div>

      {error && (
        <pre className="mb-3 whitespace-pre-wrap rounded bg-mp-bg p-3 text-xs text-mp-red">
          {error}
        </pre>
      )}
      {rows && rows.length > 0 ? (
        <>
          <p className="mb-2 text-xs text-mp-muted">
            {mismatchCount === 0
              ? 'すべてのテストケースで期待される出力と一致しました。'
              : `${mismatchCount} 件が期待される出力と一致していません。解答例が正しいことを確認できたら、「実際の出力を期待値にする」で期待される出力を上書きできます。`}
          </p>
          {(mismatchTargets.length > 0 || emptyExpectedTargets.length > 0) && (
            <div className="mb-3 flex flex-wrap gap-2">
              {emptyExpectedTargets.length > 0 && (
                <button
                  type="button"
                  onClick={() => onApplyBulk(emptyExpectedTargets)}
                  disabled={applyingBulk}
                  className="rounded bg-mp-cyan px-3 py-1.5 text-xs font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
                >
                  {applyingBulk
                    ? '反映中...'
                    : `期待値が空のケースのみ反映（${emptyExpectedTargets.length}件）`}
                </button>
              )}
              {mismatchTargets.length > 0 && (
                <button
                  type="button"
                  onClick={() => onApplyBulk(mismatchTargets)}
                  disabled={applyingBulk}
                  className="rounded border border-mp-border bg-mp-surface-hover px-3 py-1.5 text-xs font-bold hover:opacity-90 disabled:opacity-50"
                >
                  {applyingBulk
                    ? '上書き中...'
                    : `不一致の期待値をすべて上書き（${mismatchTargets.length}件）`}
                </button>
              )}
            </div>
          )}
          <div className="space-y-2">
            {rows.map((r) => {
              const meta = STATUS_META[r.status];
              return (
                <div key={r.testCaseId} className="rounded border border-mp-border bg-mp-bg p-2.5 text-xs">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      {r.label}
                      {r.isSample ? '（サンプル）' : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      {r.timeMs !== undefined && (
                        <span className="font-mono text-mp-muted">{r.timeMs} ms</span>
                      )}
                      <span className={`font-bold ${meta.cls}`}>{meta.label}</span>
                    </div>
                  </div>
                  {r.status === 'mismatch' && r.actual !== null ? (
                    <SampleDiff expected={r.expected} actual={r.actual} actualLabel="解答例の出力" />
                  ) : r.status !== 'match' ? (
                    <div className="grid grid-cols-1 gap-2 font-mono md:grid-cols-2">
                      <div>
                        <p className="text-mp-muted">期待される出力</p>
                        <pre className="whitespace-pre-wrap break-words">{r.expected || '(空)'}</pre>
                      </div>
                      <div>
                        <p className="text-mp-muted">解答例の出力</p>
                        <pre className="whitespace-pre-wrap break-words">
                          {r.actual === null ? '(なし)' : r.actual || '(空)'}
                        </pre>
                      </div>
                    </div>
                  ) : null}
                  {(r.status === 'mismatch' || r.status === 'error') && r.actual !== null && (
                    <button
                      onClick={() => onApply(r.testCaseId, r.actual as string)}
                      disabled={applyingBulk}
                      className="mt-2 rounded border border-mp-border bg-mp-surface-hover px-2 py-1 text-xs hover:opacity-90 disabled:opacity-50"
                    >
                      実際の出力を期待値にする
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      ) : !error ? (
        <p className="text-xs text-mp-muted">テストケースがありません。</p>
      ) : null}
    </div>
  );
}

function findSolution(task: TaskDetail, language: Language): string {
  return task.solutions.find((s) => s.language === language)?.code ?? '';
}

interface SolutionEditorHandle {
  save: () => Promise<void>;
  getCode: () => string;
}

// The teacher-only reference solution for this task's language, with its own
// "解答例を保存" button — saved separately from the task metadata form. Also
// drives "解答例でテストケースを検証" (results are rendered by the parent).
function SolutionEditor({
  ref,
  taskId,
  language,
  starterCode,
  initialCode,
  initialSavedCode,
  canCheck,
  checking,
  dirtyTestCaseCount,
  onRunCheck,
  onDirtyChange,
  onCmdS,
}: {
  ref?: Ref<SolutionEditorHandle>;
  taskId: string;
  language: Language;
  starterCode: string;
  initialCode: string;
  // The actual last-persisted solution, when it differs from `initialCode`
  // (e.g. an AiAssistPanel apply seeds `initialCode` with a not-yet-saved
  // draft) — used only to seed `savedCode` below, so `dirty` starts `true`
  // instead of comparing the draft against itself. Defaults to `initialCode`
  // for the normal case (nothing to apply, both are the same saved value).
  initialSavedCode?: string;
  canCheck: boolean;
  checking: boolean;
  dirtyTestCaseCount: number;
  onRunCheck: (code: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onCmdS?: () => void;
}) {
  const [code, setCode] = useState(initialCode);
  // Tracked separately from `initialCode` (a prop that only changes on a full
  // task reload) so dirty correctly clears right after a successful save,
  // not just after the page is reloaded.
  const [savedCode, setSavedCode] = useState(initialSavedCode ?? initialCode);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copyConfirmOpen, setCopyConfirmOpen] = useState(false);

  const dirty = code !== savedCode;

  useEffect(() => {
    onDirtyChange?.(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty]);
  useEffect(() => {
    return () => onDirtyChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveSolution() {
    if (!dirty) return;
    setSaving(true);
    setSaveError(null);
    try {
      await upsertSolution(taskId, language, code);
      setSavedCode(code);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : '解答例の保存に失敗しました。');
      throw err;
    } finally {
      setSaving(false);
    }
  }

  useImperativeHandle(ref, () => ({
    save: saveSolution,
    getCode: () => code,
  }));

  function handleSave() {
    void saveSolution().catch(() => {});
  }

  function handleRequestCopyStarter() {
    if (starterCode.trim() === '') return;
    if (code.trim() !== '') {
      setCopyConfirmOpen(true);
    } else {
      setCode(starterCode);
    }
  }

  const trimmed = code.trim();

  return (
    <div className="mb-4 rounded-lg border border-mp-border bg-mp-surface p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-mp-muted">
          解答例コード（{LANGUAGE_LABEL[language]}） — 生徒には非公開
        </h3>
        <button
          type="button"
          onClick={handleRequestCopyStarter}
          disabled={starterCode.trim() === ''}
          title={
            starterCode.trim() === ''
              ? '初期テンプレートコードが空です'
              : '基本情報の初期テンプレートコードを解答例エディタへコピーします'
          }
          className="rounded border border-mp-border bg-mp-bg px-2.5 py-1 text-xs font-semibold hover:bg-mp-surface-hover disabled:opacity-50"
        >
          初期テンプレートをコピー
        </button>
      </div>
      <ConfirmDialog
        open={copyConfirmOpen}
        title="初期テンプレートをコピー"
        message="現在の解答例コードを上書きして、初期テンプレートコードをコピーします。よろしいですか？"
        confirmLabel="上書きしてコピー"
        onConfirm={() => {
          setCopyConfirmOpen(false);
          setCode(starterCode);
        }}
        onCancel={() => setCopyConfirmOpen(false)}
      />
      <div className="mb-2">
        <CodeEditor
          value={code}
          onChange={setCode}
          language={MONACO_LANGUAGE[language]}
          height={220}
          onCmdS={onCmdS}
        />
      </div>
      {saveError && <p className="mb-2 text-xs text-mp-red">{saveError}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {dirty && <span className="text-xs font-bold text-mp-orange">● 未保存</span>}
        <button
          onClick={handleSave}
          disabled={saving || !dirty}
          className="rounded border border-mp-border bg-mp-surface-hover px-3 py-1.5 text-sm hover:opacity-90 disabled:opacity-50"
        >
          {saving ? '保存中...' : saved ? '保存しました' : '解答例を保存'}
        </button>
        <button
          onClick={() => onRunCheck(code)}
          disabled={checking || !canCheck || trimmed === ''}
          title={
            !canCheck
              ? 'テストケースを追加してください'
              : trimmed === ''
                ? '解答例コードを入力してください'
                : undefined
          }
          className="rounded bg-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
        >
          {checking ? '検証中...' : '解答例でテストケースを検証'}
        </button>
        {dirtyTestCaseCount > 0 && (
          <span className="text-xs text-mp-orange">
            ※ 未保存のテストケース（{dirtyTestCaseCount}件）は検証時に自動保存されます
          </span>
        )}
      </div>
    </div>
  );
}
