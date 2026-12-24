import type { Language } from '../types/exam';
import type { EditorMarker } from '../components/CodeEditor';

// Beginner-oriented check for full-width characters typed by mistake with a
// Japanese IME on (`；` `（` `”` U+3000 space ...). Compilers report these with
// messages that are hard to read for a first-year student ("stray '\357' in
// program", "invalid character"), so the editor flags them as warnings while
// the student types, before anything is run.
//
// Only code is checked: string literals and comments are skipped, because
// Japanese text there is legitimate (printf("こんにちは\n") etc.). The scanner
// is a small tokenizer, not a parser — good enough to tell code from
// strings/comments in the programs students write.

export interface FullwidthIssue {
  line: number; // 1-based
  column: number; // 1-based (UTF-16 code units, like Monaco)
  char: string;
  // Half-width replacement shown in the message ('' when there is none).
  replacement: string;
  message: string;
}

const SPECIAL_REPLACEMENTS: Record<string, string> = {
  '　': ' ', // 全角スペース
  '“': '"', // “
  '”': '"', // ”
  '‘': "'", // ‘
  '’': "'", // ’
  '、': ',', // 、
  '。': '.', // 。
  '×': '*',
  '÷': '/',
  '〜': '~', // U+301C, unlike the full-width ～
  '‐': '-',
  '–': '-',
  '—': '-',
  '−': '-', // U+2212
};

// What the - key gives with the IME on. Also a letter of names such as
// データ, so it counts only away from Japanese text.
const LONG_VOWEL = 'ー';
const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff々]/;
const isMinusSlip = (source: string, i: number) =>
  source[i] === LONG_VOWEL && !JAPANESE.test(source[i - 1] ?? '') && !JAPANESE.test(source[i + 1] ?? '');

function replacementFor(ch: string): string | null {
  const code = ch.charCodeAt(0);
  // Full-width forms of ASCII ！..～ map 1:1 onto ! .. ~.
  if (code >= 0xff01 && code <= 0xff5e) return String.fromCharCode(code - 0xfee0);
  return SPECIAL_REPLACEMENTS[ch] ?? null;
}

function messageFor(ch: string, replacement: string): string {
  if (ch === LONG_VOWEL) return '全角の「ー」（長音）があります。引き算・マイナスなら、半角の「-」に直してください。';
  if (ch === '　') return '全角スペースがあります。半角スペースに直してください。';
  return `全角の「${ch}」があります。半角の「${replacement}」に直してください。`;
}

interface Syntax {
  lineComment: string;
  blockComment: boolean;
  quotes: string[];
  tripleQuotes: boolean;
  backtick: boolean;
}

function syntaxFor(language: Language): Syntax {
  switch (language) {
    case 'PYTHON':
      return { lineComment: '#', blockComment: false, quotes: ['"', "'"], tripleQuotes: true, backtick: false };
    case 'JS':
    case 'TS':
      return { lineComment: '//', blockComment: true, quotes: ['"', "'"], tripleQuotes: false, backtick: true };
    case 'JAVA':
      // Java text blocks use """ ... """.
      return { lineComment: '//', blockComment: true, quotes: ['"', "'"], tripleQuotes: true, backtick: false };
    case 'C':
    default:
      return { lineComment: '//', blockComment: true, quotes: ['"', "'"], tripleQuotes: false, backtick: false };
  }
}

type State =
  | { kind: 'code' }
  | { kind: 'lineComment' }
  | { kind: 'blockComment' }
  // `multiline` strings (triple-quoted, template literals) survive newlines;
  // ordinary ones end at the newline even when unterminated, so one missing
  // quote doesn't hide every later line from the check.
  | { kind: 'string'; delimiter: string; multiline: boolean };

export function findFullwidthIssues(language: Language, source: string): FullwidthIssue[] {
  const syntax = syntaxFor(language);
  const issues: FullwidthIssue[] = [];
  let state: State = { kind: 'code' };
  let line = 1;
  let column = 1;
  let i = 0;

  const advance = (n: number) => {
    i += n;
    column += n;
  };

  while (i < source.length) {
    const ch = source[i];

    if (ch === '\n') {
      if (state.kind === 'lineComment' || (state.kind === 'string' && !state.multiline)) {
        state = { kind: 'code' };
      }
      i += 1;
      line += 1;
      column = 1;
      continue;
    }

    if (state.kind === 'lineComment') {
      advance(1);
      continue;
    }

    if (state.kind === 'blockComment') {
      if (source.startsWith('*/', i)) {
        state = { kind: 'code' };
        advance(2);
      } else {
        advance(1);
      }
      continue;
    }

    if (state.kind === 'string') {
      if (ch === '\\') {
        // Skip the escaped character, unless it is a newline (handled above
        // on the next iteration so line numbers stay right).
        advance(source[i + 1] === '\n' ? 1 : 2);
        continue;
      }
      if (source.startsWith(state.delimiter, i)) {
        advance(state.delimiter.length);
        state = { kind: 'code' };
        continue;
      }
      advance(1);
      continue;
    }

    // state: code
    if (source.startsWith(syntax.lineComment, i)) {
      state = { kind: 'lineComment' };
      advance(syntax.lineComment.length);
      continue;
    }
    if (syntax.blockComment && source.startsWith('/*', i)) {
      state = { kind: 'blockComment' };
      advance(2);
      continue;
    }
    if (syntax.backtick && ch === '`') {
      state = { kind: 'string', delimiter: '`', multiline: true };
      advance(1);
      continue;
    }
    if (syntax.quotes.includes(ch)) {
      const triple = ch.repeat(3);
      if (syntax.tripleQuotes && source.startsWith(triple, i)) {
        state = { kind: 'string', delimiter: triple, multiline: true };
        advance(3);
      } else {
        state = { kind: 'string', delimiter: ch, multiline: false };
        advance(1);
      }
      continue;
    }

    const replacement = isMinusSlip(source, i) ? '-' : replacementFor(ch);
    if (replacement !== null) {
      issues.push({ line, column, char: ch, replacement, message: messageFor(ch, replacement) });
    }
    advance(1);
  }

  return issues;
}

export function fullwidthMarkers(issues: FullwidthIssue[]): EditorMarker[] {
  return issues.map((issue) => ({
    line: issue.line,
    column: issue.column,
    endColumn: issue.column + 1,
    message: issue.message,
    severity: 'warning',
  }));
}

// One-line summary for under the editor, e.g.
// "全角文字が 3 か所あります（2行目「；」、5行目「（」ほか）".
export function summarizeFullwidthIssues(issues: FullwidthIssue[], maxListed = 2): string | null {
  if (issues.length === 0) return null;
  const listed = issues
    .slice(0, maxListed)
    .map((issue) => `${issue.line}行目「${issue.char === '　' ? '全角スペース' : issue.char}」`)
    .join('、');
  const more = issues.length > maxListed ? 'ほか' : '';
  return `全角文字が ${issues.length} か所あります（${listed}${more}）。半角に直してください。`;
}
