import type { MonacoEditorOptions } from '../runner/monacoLoader';

// Code-editor display preferences, per browser (localStorage), applied to
// every CodeEditor (student task pages and teacher editors alike).
//
// Deliberately limited to things that don't write code for the student:
// size, wrapping, and switching Monaco's *existing* typing aids (word
// suggestions, auto-closed brackets/quotes) off. Nothing here adds input
// help, so the keystroke/paste metrics keep their meaning; turning the aids
// off only makes a student type more of the program themselves.

export interface EditorSettings {
  fontSize: number;
  wordWrap: boolean;
  // Monaco's suggestion popup (keywords / words already in the file).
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

export function toMonacoOptions(settings: EditorSettings): MonacoEditorOptions {
  return {
    fontSize: settings.fontSize,
    wordWrap: settings.wordWrap ? 'on' : 'off',
    // Monaco's default when on: suggest in code, not in comments/strings.
    quickSuggestions: settings.suggestions ? { other: 'on', comments: 'off', strings: 'off' } : false,
    suggestOnTriggerCharacters: settings.suggestions,
    wordBasedSuggestions: settings.suggestions ? 'matchingDocuments' : 'off',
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
