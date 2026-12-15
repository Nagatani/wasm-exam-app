import type { Monaco } from './monacoLoader';

/**
 * Editor themes matching the page palette (src/styles/tokens.css):
 * dark = the official "Monokai Pro" VS Code theme, light = Solarized Light
 * (Ethan Schoonover's palette with its usual syntax mapping). Syntax colors
 * are the palettes' own; only the page's accents are deepened for contrast.
 */
interface EditorThemeSpec {
  base: 'vs-dark' | 'vs';
  colors: {
    background: string;
    foreground: string;
    lineNumber: string;
    selection: string;
  };
  rules: {
    comment: string;
    string: string;
    keyword: string;
    storage: string;
    storageType: string;
    number: string;
    function: string;
    type: string;
    constant: string;
    tag: string;
    attribute: string;
  };
}

const MONOKAI_PRO_DARK: EditorThemeSpec = {
  base: 'vs-dark',
  colors: {
    background: '#2d2a2e',
    foreground: '#fcfcfa',
    lineNumber: '#5b595c',
    selection: '#c1c0c026',
  },
  rules: {
    comment: '#727072',
    string: '#ffd866',
    keyword: '#ff6188',
    storage: '#ff6188',
    storageType: '#78dce8',
    number: '#ab9df2',
    function: '#a9dc76',
    type: '#78dce8',
    constant: '#ab9df2',
    tag: '#ff6188',
    attribute: '#78dce8',
  },
};

// Solarized Light. Foreground is base01 rather than base00 and comments base0
// rather than base1: Solarized's own values are faint on base3 (about 4:1 and
// 2.5:1), and students read starter-code comments as instructions.
const SOLARIZED_LIGHT: EditorThemeSpec = {
  base: 'vs',
  colors: {
    background: '#fdf6e3',
    foreground: '#586e75',
    lineNumber: '#93a1a1',
    selection: '#0736421f',
  },
  rules: {
    comment: '#839496',
    string: '#2aa198',
    keyword: '#859900',
    storage: '#859900',
    storageType: '#b58900',
    number: '#d33682',
    function: '#268bd2',
    type: '#b58900',
    constant: '#cb4b16',
    tag: '#268bd2',
    attribute: '#b58900',
  },
};

function toMonacoTheme(spec: EditorThemeSpec): Parameters<Monaco['editor']['defineTheme']>[1] {
  const { rules, colors } = spec;
  return {
    base: spec.base,
    inherit: true,
    rules: [
      { token: 'comment', foreground: rules.comment.slice(1), fontStyle: 'italic' },
      { token: 'string', foreground: rules.string.slice(1) },
      { token: 'keyword', foreground: rules.keyword.slice(1) },
      { token: 'storage', foreground: rules.storage.slice(1) },
      { token: 'keyword.type', foreground: rules.storageType.slice(1) },
      { token: 'number', foreground: rules.number.slice(1) },
      { token: 'entity.name.function', foreground: rules.function.slice(1) },
      { token: 'type', foreground: rules.type.slice(1) },
      { token: 'constant', foreground: rules.constant.slice(1) },
      { token: 'tag', foreground: rules.tag.slice(1) },
      { token: 'attribute.name', foreground: rules.attribute.slice(1) },
    ],
    colors: {
      'editor.background': colors.background,
      'editor.foreground': colors.foreground,
      'editorLineNumber.foreground': colors.lineNumber,
      'editor.selectionBackground': colors.selection,
    },
  };
}

export const MONACO_DARK_THEME_NAME = 'monokai-pro-dark';
export const MONACO_LIGHT_THEME_NAME = 'solarized-light';

let defined = false;

export function ensureEditorThemes(monaco: Monaco) {
  if (defined) return;
  monaco.editor.defineTheme(MONACO_DARK_THEME_NAME, toMonacoTheme(MONOKAI_PRO_DARK));
  monaco.editor.defineTheme(MONACO_LIGHT_THEME_NAME, toMonacoTheme(SOLARIZED_LIGHT));
  defined = true;
}
