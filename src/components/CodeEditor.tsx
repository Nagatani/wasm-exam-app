import { useContext, useEffect, useId, useRef, useState } from 'react';
import { ReadOnlyContext } from './readOnlyContext';
import { useTheme } from '../contexts/useTheme';
import {
  loadMonaco,
  type Monaco,
  type MonacoDisposable,
  type MonacoStandaloneEditor,
} from '../runner/monacoLoader';
import { ensureEditorCompletions } from '../runner/monacoCompletions';
import { EDITOR_THEMES, ensureEditorThemes } from '../runner/monacoThemes';
import {
  clampFontSize,
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  loadEditorSettings,
  onEditorSettingsChanged,
  saveEditorSettings,
  toMonacoOptions,
} from '../lib/editorSettings';
import { editorCopyText } from '../lib/activityTracker';
import { PlainEditor } from './PlainEditor';

export interface EditorMarker {
  line: number;
  column: number;
  endColumn?: number;
  message: string;
  severity: 'error' | 'warning';
}

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  language?: 'c' | 'java' | 'javascript' | 'typescript' | 'python' | 'plaintext';
  // A CSS height, or 'fill': take the parent's height (the parent must have
  // a definite height, e.g. .task-editor-slot); the editor area shrinks to
  // leave room for the footer.
  height?: string | number | 'fill';
  readOnly?: boolean;
  // Fired per physical keydown that can produce/modify content (modifier-only
  // presses like a lone Ctrl/Shift are excluded). Used to build a "keystroke
  // count" a teacher can compare against the pasted-character count below to
  // spot answers that were mostly pasted in rather than typed.
  onKeystroke?: () => void;
  // Fired once per paste action with the number of characters that landed in
  // the model, so paste volume can be distinguished from a few keystrokes.
  onPasteText?: (charCount: number) => void;
  // Fired on a copy or cut inside the editor with the text it puts on the
  // clipboard (操作の記録, hooks/useActivityLog.ts).
  onCopyText?: (kind: 'copy' | 'cut', text: string) => void;
  // Bound to Ctrl/Cmd+Enter inside the editor. Registered once on mount, so
  // the callback must stay valid for the editor's lifetime (wrap a ref if it
  // needs to see fresh state).
  onCmdEnter?: () => void;
  // Bound to Ctrl/Cmd+S inside the editor. Registered once on mount; reads the
  // latest callback through `latestRef`.
  onCmdS?: () => void;
  // Squiggly diagnostics to overlay (e.g. parsed compile-error locations).
  // Replaces any previously set ones each render; pass [] to clear.
  markers?: EditorMarker[];
  // Accessible name for the editor region and Monaco's internal textarea.
  // Defaults to `${language} コードエディタ`.
  ariaLabel?: string;
  // 入力補完 allowed here: a task page passes its exam's
  // exams.editorCompletion. The browser's setting can still turn it off.
  completion?: boolean;
}

const LANGUAGE_DISPLAY: Record<NonNullable<CodeEditorProps['language']>, string> = {
  c: 'C',
  java: 'Java',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  plaintext: 'テキスト',
};

// Modifier keys fire their own onKeyDown when pressed alone (e.g. tapping
// Ctrl before Ctrl+V) — excluded so they don't inflate the keystroke count.
function isModifierOnlyKey(monaco: Monaco, keyCode: number): boolean {
  const { KeyCode } = monaco;
  return (
    keyCode === KeyCode.Ctrl ||
    keyCode === KeyCode.Shift ||
    keyCode === KeyCode.Alt ||
    keyCode === KeyCode.Meta ||
    keyCode === KeyCode.CapsLock
  );
}

const MARKER_OWNER = 'compile-errors';

function applyMarkers(
  editor: MonacoStandaloneEditor,
  monaco: Monaco,
  markers: EditorMarker[] | undefined,
) {
  const model = editor.getModel();
  if (!model) return;
  monaco.editor.setModelMarkers(
    model,
    MARKER_OWNER,
    (markers ?? []).map((m) => ({
      startLineNumber: m.line,
      startColumn: m.column,
      endLineNumber: m.line,
      endColumn: m.endColumn ?? m.column + 1,
      message: m.message,
      severity:
        m.severity === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
    })),
  );
}

export function CodeEditor({
  value,
  onChange,
  language = 'c',
  height = 300,
  readOnly: readOnlyProp = false,
  onKeystroke,
  onPasteText,
  onCopyText,
  onCmdEnter,
  onCmdS,
  markers,
  ariaLabel,
  completion = true,
}: CodeEditorProps) {
  const readOnlySection = useContext(ReadOnlyContext);
  const readOnly = readOnlyProp || readOnlySection;
  const { theme } = useTheme();
  const themeName = EDITOR_THEMES[theme].name;
  const hintId = useId();
  const resolvedAriaLabel = ariaLabel ?? `${LANGUAGE_DISPLAY[language]} コードエディタ`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<MonacoStandaloneEditor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const isSyncingFromPropRef = useRef(false);
  // Couldn't load Monaco (retries included): a plain text field takes its
  // place. `loadAttempt` counts the 読み込み直す clicks.
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Per-browser display preferences (lib/editorSettings), shared by every
  // editor on the page and kept in sync when changed here or on /settings.
  const [settings, setSettings] = useState(loadEditorSettings);

  const latestRef = useRef({
    value,
    language,
    themeName,
    readOnly,
    markers,
    resolvedAriaLabel,
    settings,
    completion,
    onChange,
    onKeystroke,
    onPasteText,
    onCopyText,
    onCmdEnter,
    onCmdS,
  });

  useEffect(() => {
    latestRef.current = {
      value,
      language,
      themeName,
      readOnly,
      markers,
      resolvedAriaLabel,
      settings,
      completion,
      onChange,
      onKeystroke,
      onPasteText,
      onCopyText,
      onCmdEnter,
      onCmdS,
    };
  });

  useEffect(() => {
    let cancelled = false;
    const disposables: MonacoDisposable[] = [];

    loadMonaco()
      .then((monaco) => {
        if (cancelled || !containerRef.current) return;
        ensureEditorThemes(monaco);
        ensureEditorCompletions(monaco);
        const latest = latestRef.current;

        const editor = monaco.editor.create(containerRef.current, {
          value: latest.value,
          language: latest.language,
          theme: latest.themeName,
          ...toMonacoOptions(latest.settings, latest.completion),
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          automaticLayout: true,
          readOnly: latest.readOnly,
          ariaLabel: latest.resolvedAriaLabel,
          accessibilitySupport: 'auto',
        });

        editorRef.current = editor;
        monacoRef.current = monaco;

        disposables.push(
          editor.onDidChangeModelContent(() => {
            if (isSyncingFromPropRef.current) return;
            latestRef.current.onChange(editor.getValue());
          }),
        );

        disposables.push(
          editor.onKeyDown((e) => {
            if (isModifierOnlyKey(monaco, e.keyCode)) return;
            latestRef.current.onKeystroke?.();
          }),
        );

        disposables.push(
          editor.onDidPaste((e) => {
            const model = editor.getModel();
            const pastedText = model ? model.getValueInRange(e.range) : '';
            latestRef.current.onPasteText?.(pastedText.length);
          }),
        );

        // Copy / cut: read the selection before the editor handles the event.
        const domNode = editor.getDomNode();
        if (domNode) {
          const onClipboard = (e: ClipboardEvent) => {
            const model = editor.getModel();
            const selections = editor.getSelections() ?? [];
            if (!model || selections.length === 0) return;
            const text = editorCopyText(
              selections.map((r) => model.getValueInRange(r)),
              selections.map((r) => model.getLineContent(r.positionLineNumber)),
            );
            latestRef.current.onCopyText?.(e.type === 'cut' ? 'cut' : 'copy', text);
          };
          domNode.addEventListener('copy', onClipboard, true);
          domNode.addEventListener('cut', onClipboard, true);
          disposables.push({
            dispose: () => {
              domNode.removeEventListener('copy', onClipboard, true);
              domNode.removeEventListener('cut', onClipboard, true);
            },
          });
        }

        if (latest.onCmdEnter) {
          disposables.push(
            editor.addAction({
              id: 'code-editor-cmd-enter',
              label: '実行',
              keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
              run: () => latestRef.current.onCmdEnter?.(),
            }),
          );
        }

        if (latest.onCmdS) {
          disposables.push(
            editor.addAction({
              id: 'code-editor-cmd-s',
              label: 'すべて保存',
              keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
              run: () => latestRef.current.onCmdS?.(),
            }),
          );
        }

        applyMarkers(editor, monaco, latest.markers);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadFailed(true);
        }
      });

    return () => {
      cancelled = true;
      for (const d of disposables) d.dispose();
      disposables.length = 0;

      const editor = editorRef.current;
      const monaco = monacoRef.current;
      if (editor) {
        const model = editor.getModel();
        if (model && monaco) {
          monaco.editor.setModelMarkers(model, MARKER_OWNER, []);
        }
        editor.dispose();
        model?.dispose();
        editorRef.current = null;
      }
      monacoRef.current = null;
    };
  }, [loadAttempt]);

  // Sync controlled `value` into the editor without triggering `onChange` or
  // moving the cursor when the model already matches. External calls like
  // `window.monaco.editor.getModels()[0].setValue(code)` (used by E2E) run
  // with `isSyncingFromPropRef.current === false` and flow through `onChange`.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editor.getValue() === value) return;
    const model = editor.getModel();
    isSyncingFromPropRef.current = true;
    try {
      if (model) model.setValue(value);
      else editor.setValue(value);
    } finally {
      isSyncingFromPropRef.current = false;
    }
  }, [value]);

  useEffect(() => {
    const model = editorRef.current?.getModel();
    const monaco = monacoRef.current;
    if (model && monaco) {
      monaco.editor.setModelLanguage(model, language);
    }
  }, [language]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (monaco) {
      ensureEditorThemes(monaco);
      monaco.editor.setTheme(themeName);
    }
  }, [themeName]);

  useEffect(() => {
    editorRef.current?.updateOptions({ readOnly });
  }, [readOnly]);

  useEffect(() => onEditorSettingsChanged(() => setSettings(loadEditorSettings())), []);

  useEffect(() => {
    editorRef.current?.updateOptions(toMonacoOptions(settings, completion));
  }, [settings, completion]);

  const changeFontSize = (delta: number) =>
    saveEditorSettings({ ...settings, fontSize: clampFontSize(settings.fontSize + delta) });

  useEffect(() => {
    editorRef.current?.updateOptions({ ariaLabel: resolvedAriaLabel });
  }, [resolvedAriaLabel]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (editor && monaco) {
      applyMarkers(editor, monaco, markers);
    }
  }, [markers]);

  const fill = height === 'fill';
  const heightStyle = fill ? undefined : typeof height === 'number' ? `${height}px` : height;

  return (
    <div
      role="region"
      aria-label={resolvedAriaLabel}
      aria-describedby={hintId}
      className={`overflow-hidden rounded border border-default${fill ? ' flex h-full flex-col' : ''}`}
    >
      {loadFailed ? (
        <PlainEditor
          value={value}
          onChange={onChange}
          readOnly={readOnly}
          ariaLabel={resolvedAriaLabel}
          fontSize={settings.fontSize}
          height={heightStyle}
          onKeystroke={onKeystroke}
          onPasteText={onPasteText}
          onCopyText={onCopyText}
          onCmdEnter={onCmdEnter}
          onCmdS={onCmdS}
          onReload={() => {
            setLoadFailed(false);
            setLoadAttempt((n) => n + 1);
          }}
        />
      ) : (
        <div ref={containerRef} style={{ height: heightStyle }} className={fill ? 'min-h-0 flex-1' : undefined} />
      )}
      <div className="flex items-center justify-between gap-2 border-t border-default bg-surface px-2 py-1 text-2xs text-muted">
        <p
          id={hintId}
          className="min-w-0 truncate"
          title="キーボード操作: Ctrl+M（macOS: Control+Shift+M）で Tab キーによるフォーカス移動を切り替え"
        >
          キーボード操作: <kbd className="font-mono">Ctrl+M</kbd>（macOS:{' '}
          <kbd className="font-mono">Control+Shift+M</kbd>）で Tab キーによるフォーカス移動を切り替え
        </p>
        <div className="flex shrink-0 items-center gap-1" role="group" aria-label="文字サイズ">
          <button
            type="button"
            onClick={() => changeFontSize(-1)}
            disabled={settings.fontSize <= EDITOR_FONT_SIZE_MIN}
            aria-label="文字を小さくする"
            title="文字を小さくする"
            className="btn btn--outline btn--xs leading-5 font-normal px-1.5 py-0"
          >
            A−
          </button>
          <span className="w-8 text-center tabular-nums" aria-live="polite">
            {settings.fontSize}px
          </span>
          <button
            type="button"
            onClick={() => changeFontSize(1)}
            disabled={settings.fontSize >= EDITOR_FONT_SIZE_MAX}
            aria-label="文字を大きくする"
            title="文字を大きくする"
            className="btn btn--outline btn--xs leading-5 font-normal px-1.5 py-0"
          >
            A+
          </button>
        </div>
      </div>
    </div>
  );
}
