import type { MonacoEditorOptions } from '../runner/monacoLoader';

// Code-editor display preferences, per browser (localStorage), applied to
// every CodeEditor (student task pages and teacher editors alike).
//
// Size, wrapping, and switching the typing aids (completion, auto-closed
// brackets/quotes) off. Whether completion is offered at all is the exam's
// setting (exams.editorCompletion, the `completionAllowed` argument below);
// a student can only turn it off for themselves, never on where the exam
// has it off.

export interface EditorSettings {
  fontSize: number;
  wordWrap: boolean;
  // The completion popup (the language's keywords and basic functions, names
  // already in the code — src/runner/monacoCompletions.ts).
  suggestions: boolean;
  // Auto-inserting the closing ) ] } " ' after typing the opening one.
  autoClosing: boolean;
}

export const EDITOR_FONT_SIZE_MIN = 12;
export const EDITOR_FONT_SIZE_MAX = 24;

// The defaults are the editor's behavior before these settings existed.
export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  fontSize: 14,
  wordWrap: false,
  suggestions: true,
  autoClosing: true,
};

const STORAGE_KEY = 'wasm-exam-editor-settings';
const CHANGE_EVENT = 'wasm-exam-editor-settings-changed';

export function clampFontSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_EDITOR_SETTINGS.fontSize;
  return Math.min(EDITOR_FONT_SIZE_MAX, Math.max(EDITOR_FONT_SIZE_MIN, Math.round(size)));
}

// Accepts whatever was stored (possibly hand-edited, from an older version,
// or not JSON at all) and returns a complete, valid settings object.
export function parseEditorSettings(raw: string | null): EditorSettings {
  if (!raw) return { ...DEFAULT_EDITOR_SETTINGS };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_EDITOR_SETTINGS };
  }
  if (typeof value !== 'object' || value === null) return { ...DEFAULT_EDITOR_SETTINGS };
  const v = value as Record<string, unknown>;
  const bool = (key: keyof EditorSettings) =>
    typeof v[key] === 'boolean' ? (v[key] as boolean) : (DEFAULT_EDITOR_SETTINGS[key] as boolean);
  return {
    fontSize:
      typeof v.fontSize === 'number' ? clampFontSize(v.fontSize) : DEFAULT_EDITOR_SETTINGS.fontSize,
    wordWrap: bool('wordWrap'),
    suggestions: bool('suggestions'),
    autoClosing: bool('autoClosing'),
  };
}

// Every kind of suggestion Monaco can show (its `suggest.show*` options).
// Turning them all off is what also silences an explicit Ctrl+Space and
// JS/TS's language service, which quickSuggestions alone don't.
const SUGGEST_KINDS = [
  'Methods', 'Functions', 'Constructors', 'Deprecated', 'Fields', 'Variables', 'Classes', 'Structs',
  'Interfaces', 'Modules', 'Properties', 'Events', 'Operators', 'Units', 'Values', 'Constants', 'Enums',
  'EnumMembers', 'Keywords', 'Words', 'Colors', 'Files', 'References', 'Customcolors', 'Folders',
  'TypeParameters', 'Snippets', 'Users', 'Issues',
] as const;

function suggestKinds(show: boolean): Record<string, boolean> {
  return Object.fromEntries(SUGGEST_KINDS.map((k) => [`show${k}`, show]));
}

// `completionAllowed`: the exam's 入力補完 setting (true outside a task page).
export function toMonacoOptions(settings: EditorSettings, completionAllowed = true): MonacoEditorOptions {
  const completion = completionAllowed && settings.suggestions;
  return {
    fontSize: settings.fontSize,
    wordWrap: settings.wordWrap ? 'on' : 'off',
    // Monaco's default when on: suggest in code, not in comments/strings.
    quickSuggestions: completion ? { other: 'on', comments: 'off', strings: 'off' } : false,
    suggestOnTriggerCharacters: completion,
    // Monaco's own word list is dropped as soon as a language provider
    // answers, so the providers (src/runner/monacoCompletions.ts) add the
    // code's words themselves; off here to avoid listing them twice.
    wordBasedSuggestions: 'off',
    suggest: suggestKinds(completion),
    parameterHints: { enabled: completion },
    autoClosingBrackets: settings.autoClosing ? 'languageDefined' : 'never',
    autoClosingQuotes: settings.autoClosing ? 'languageDefined' : 'never',
  };
}

export function loadEditorSettings(): EditorSettings {
  try {
    return parseEditorSettings(localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...DEFAULT_EDITOR_SETTINGS };
  }
}

export function saveEditorSettings(settings: EditorSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage full / disabled: the change still applies to this page view.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function onEditorSettingsChanged(handler: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, handler);
  return () => window.removeEventListener(CHANGE_EVENT, handler);
}
