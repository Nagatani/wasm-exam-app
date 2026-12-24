import type { Theme } from '../lib/theme';
import type { Monaco } from './monacoLoader';

/**
 * Editor themes matching the page palette (src/styles/tokens.css):
 * dark = the official "Monokai Pro" VS Code theme, light = Solarized Light
 * (Ethan Schoonover's palette with its usual syntax mapping), white / black =
 * GitHub Light / Dark syntax colors on pure white / black. Syntax colors
 * keep the palettes' hues; those too faint on their background are deepened
 * (lightened on dark) to 4.5:1, line numbers to 3:1 (src/lib/theme.test.ts).
 */
interface EditorThemeSpec {
  // The name it's registered under in Monaco.
  name: string;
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
  name: 'monokai-pro-dark',
  base: 'vs-dark',
  colors: {
    background: '#2d2a2e',
    foreground: '#fcfcfa',
    lineNumber: '#757476',
    selection: '#c1c0c026',
  },
  rules: {
    comment: '#929192',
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

// Solarized Light. Foreground is base01 rather than base00 and the syntax
// colors are darker than Solarized's own, which are faint on base3 (2.5:1 to
// 4.3:1): students read starter-code comments as instructions.
const SOLARIZED_LIGHT: EditorThemeSpec = {
  name: 'solarized-light',
  base: 'vs',
  colors: {
    background: '#fdf6e3',
    foreground: '#586e75',
    lineNumber: '#849191',
    selection: '#0736421f',
  },
  rules: {
    comment: '#667375',
    string: '#217e77',
    keyword: '#687700',
    storage: '#687700',
    storageType: '#8f6c00',
    number: '#c8337b',
    function: '#2076b3',
    type: '#8f6c00',
    constant: '#c34815',
    tag: '#2076b3',
    attribute: '#8f6c00',
  },
};

const GITHUB_WHITE: EditorThemeSpec = {
  name: 'github-white',
  base: 'vs',
  colors: {
    background: '#ffffff',
    foreground: '#1f2328',
    lineNumber: '#8c959f',
    selection: '#0969da33',
  },
  rules: {
    comment: '#59636e',
    string: '#0a3069',
    keyword: '#cf222e',
    storage: '#cf222e',
    storageType: '#953800',
    number: '#0550ae',
    function: '#8250df',
    type: '#953800',
    constant: '#0550ae',
    tag: '#116329',
    attribute: '#0550ae',
  },
};

const GITHUB_BLACK: EditorThemeSpec = {
  name: 'github-black',
  base: 'vs-dark',
  colors: {
    background: '#000000',
    foreground: '#f0f6fc',
    lineNumber: '#6e7681',
    selection: '#388bfd66',
  },
  rules: {
    comment: '#9198a1',
    string: '#a5d6ff',
    keyword: '#ff7b72',
    storage: '#ff7b72',
    storageType: '#ffa657',
    number: '#79c0ff',
    function: '#d2a8ff',
    type: '#ffa657',
    constant: '#79c0ff',
    tag: '#7ee787',
    attribute: '#79c0ff',
  },
};

export const EDITOR_THEMES: Record<Theme, EditorThemeSpec> = {
  white: GITHUB_WHITE,
  light: SOLARIZED_LIGHT,
  dark: MONOKAI_PRO_DARK,
  black: GITHUB_BLACK,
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

let defined = false;

export function ensureEditorThemes(monaco: Monaco) {
  if (defined) return;
  for (const spec of Object.values(EDITOR_THEMES)) monaco.editor.defineTheme(spec.name, toMonacoTheme(spec));
  defined = true;
}
