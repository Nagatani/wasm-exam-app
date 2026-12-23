import { RUNTIME_SOURCES } from './runtimeSources';

// jsDelivr by default, or a self-hosted copy (see runtimeSources.ts).
const MONACO_VS_URL = RUNTIME_SOURCES.monacoVsUrl;
const MONACO_LOADER_URL = `${MONACO_VS_URL}/loader.js`;

export interface MonacoDisposable {
  dispose(): void;
}

export interface MonacoRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export interface MonacoTextModel {
  getValue(): string;
  setValue(newValue: string): void;
  getValueInRange(range: MonacoRange): string;
  getLineContent(lineNumber: number): string;
  dispose(): void;
}

export interface MonacoMarkerData {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
  message: string;
  severity: number;
}

export interface MonacoThemeRule {
  token: string;
  foreground?: string;
  background?: string;
  fontStyle?: string;
}

export interface MonacoThemeData {
  base: 'vs' | 'vs-dark' | 'hc-black' | 'hc-light';
  inherit: boolean;
  rules: MonacoThemeRule[];
  colors: Record<string, string>;
}

export interface MonacoEditorOptions {
  fontSize?: number;
  minimap?: { enabled: boolean };
  scrollBeyondLastLine?: boolean;
  automaticLayout?: boolean;
  readOnly?: boolean;
  ariaLabel?: string;
  accessibilitySupport?: 'auto' | 'off' | 'on';
  // Display/typing-aid preferences (lib/editorSettings.ts).
  wordWrap?: 'on' | 'off';
  quickSuggestions?: boolean | { other: 'on' | 'off'; comments: 'on' | 'off'; strings: 'on' | 'off' };
  suggestOnTriggerCharacters?: boolean;
  wordBasedSuggestions?: 'off' | 'currentDocument' | 'matchingDocuments';
  autoClosingBrackets?: 'languageDefined' | 'never';
  autoClosingQuotes?: 'languageDefined' | 'never';
  suggest?: Record<string, boolean>;
  parameterHints?: { enabled: boolean };
}

export interface MonacoCreateOptions extends MonacoEditorOptions {
  value?: string;
  language?: string;
  theme?: string;
}

export interface MonacoActionDescriptor {
  id: string;
  label: string;
  keybindings?: number[];
  run: (editor: MonacoStandaloneEditor) => void | Promise<void>;
}

export interface MonacoStandaloneEditor {
  getValue(): string;
  setValue(newValue: string): void;
  getModel(): MonacoTextModel | null;
  updateOptions(newOptions: MonacoEditorOptions): void;
  onDidChangeModelContent(listener: () => void): MonacoDisposable;
  onKeyDown(listener: (e: { keyCode: number }) => void): MonacoDisposable;
  onDidPaste(listener: (e: { range: MonacoRange }) => void): MonacoDisposable;
  getSelections(): (MonacoRange & { positionLineNumber: number })[] | null;
  getDomNode(): HTMLElement | null;
  addAction(descriptor: MonacoActionDescriptor): MonacoDisposable;
  dispose(): void;
}

export interface MonacoPosition {
  lineNumber: number;
  column: number;
}

export interface MonacoCompletionItem {
  label: string;
  kind: number;
  detail?: string;
  insertText: string;
  range: MonacoRange;
  sortText?: string;
}

export interface MonacoCompletionModel {
  getValue(): string;
  getLineContent(lineNumber: number): string;
}

export interface MonacoCompletionProvider {
  triggerCharacters?: string[];
  provideCompletionItems(
    model: MonacoCompletionModel,
    position: MonacoPosition,
  ): { suggestions: MonacoCompletionItem[] };
}

// The parts of monaco.languages.typescript's defaults the app configures.
export interface MonacoTsDefaults {
  getCompilerOptions(): Record<string, unknown>;
  setCompilerOptions(options: Record<string, unknown>): void;
  addExtraLib(content: string, filePath?: string): MonacoDisposable;
}

export interface Monaco {
  languages: {
    registerCompletionItemProvider(languageId: string, provider: MonacoCompletionProvider): MonacoDisposable;
    CompletionItemKind: Record<
      'Keyword' | 'Function' | 'Method' | 'Class' | 'Module' | 'Constant' | 'Property' | 'Text',
      number
    >;
    typescript?: {
      javascriptDefaults: MonacoTsDefaults;
      typescriptDefaults: MonacoTsDefaults;
    };
  };
  editor: {
    create(domElement: HTMLElement, options?: MonacoCreateOptions): MonacoStandaloneEditor;
    defineTheme(themeName: string, themeData: MonacoThemeData): void;
    setTheme(themeName: string): void;
    setModelLanguage(model: MonacoTextModel, languageId: string): void;
    setModelMarkers(model: MonacoTextModel, owner: string, markers: MonacoMarkerData[]): void;
    getModels(): MonacoTextModel[];
  };
  KeyCode: {
    Ctrl: number;
    Shift: number;
    Alt: number;
    Meta: number;
    CapsLock: number;
    Enter: number;
    KeyS: number;
  };
  KeyMod: {
    CtrlCmd: number;
  };
  MarkerSeverity: {
    Error: number;
    Warning: number;
  };
}

interface AmdRequire {
  (
    deps: string[],
    onLoad: (...modules: unknown[]) => void,
    onError?: (err: unknown) => void,
  ): void;
  config(cfg: { paths: Record<string, string> }): void;
  reset?(): void;
}

interface WindowWithMonaco extends Window {
  monaco?: Monaco;
  require?: AmdRequire;
}

// Set once every part has loaded. `window.monaco` appears before that: an
// editor created in between would lack the suggestions, among others.
let loaded = false;
let monacoPromise: Promise<Monaco> | null = null;
let failed = false;

export type MonacoReadiness = 'idle' | 'loading' | 'ready' | 'error';

/** Whether an editor can open right away (the student pages' 準備状況). */
export function monacoReadiness(): MonacoReadiness {
  if (loaded) return 'ready';
  if (monacoPromise) return 'loading';
  return failed ? 'error' : 'idle';
}

// The waits before trying again: a CDN or campus server that hiccups.
const RETRY_DELAYS_MS = [1_000, 3_000];

/**
 * Monaco, loaded once per page. A failed load is tried again twice by itself;
 * after that it rejects, and the next call starts over.
 */
export function loadMonaco(): Promise<Monaco> {
  monacoPromise ??= loadWithRetries().then(
    (monaco) => {
      loaded = true;
      return monaco;
    },
    (err) => {
      failed = true;
      monacoPromise = null;
      throw err;
    },
  );
  return monacoPromise;
}

async function loadWithRetries(): Promise<Monaco> {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await loadOnce();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return loadOnce();
}

async function loadOnce(): Promise<Monaco> {
  const win = window as unknown as WindowWithMonaco;
  if (typeof win.require?.config !== 'function') await loadLoaderScript();
  const amdRequire = win.require;
  if (typeof amdRequire?.config !== 'function') throw new Error('Monaco AMD loader failed to initialize');
  amdRequire.config({ paths: { vs: MONACO_VS_URL } });
  try {
    await new Promise<void>((resolve, reject) => {
      amdRequire(['vs/editor/editor.main'], () => resolve(), reject);
    });
  } catch (err) {
    // The loader remembers a module that failed and never fetches it again.
    amdRequire.reset?.();
    throw err;
  }
  if (!win.monaco) throw new Error('Monaco editor loaded but window.monaco is undefined');
  return win.monaco;
}

function loadLoaderScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = MONACO_LOADER_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('Failed to load Monaco AMD loader script'));
    };
    document.head.appendChild(script);
  });
}
