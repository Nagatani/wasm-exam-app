// Transpile (TS) or syntax-check (JS) once per submission; the result is run
// against every test case. `transform` is sucrase's transform() — injected so
// this file has no dependencies (the browser bundles sucrase, the judge
// installs the same version; a unit test keeps the versions equal).
//
// A syntax error is reported like a compiler's: `SyntaxError: <message>
// (line:col)` on the first line (the editor's marker reads that position),
// then the offending line of the student's code with a caret under the
// column, so the message can be read without counting lines.
export function prepareJsSource(source, language, transform) {
  if (language === 'TS') {
    try {
      // Type-stripping only: a type error never fails the judge, a syntax
      // error does.
      const { code } = transform(source, { transforms: ['typescript'], disableESTransforms: true });
      // What sucrase lets through but no engine runs: `let` twice, a `const`
      // without a value, a top-level await, an import that is used.
      try {
        new Function(code);
      } catch (err) {
        return { ok: false, js: '', error: errorMessage(err) };
      }
      return { ok: true, js: code, error: '' };
    } catch (err) {
      // sucrase parses the original source, so its position is the student's.
      return { ok: false, js: '', error: syntaxErrorReport(source, errorMessage(err), errorPosition(err)) };
    }
  }

  try {
    // Parse without executing — throws SyntaxError on malformed source.
    new Function(source);
    return { ok: true, js: source, error: '' };
  } catch (err) {
    // V8's SyntaxError carries no line/column, so the editor couldn't mark
    // it. Re-parse with sucrase only to locate the error; `new Function`
    // stays the authority on whether the code is valid.
    const position = errorPosition(err) ?? syntaxErrorPosition(source, transform);
    return { ok: false, js: '', error: syntaxErrorReport(source, errorMessage(err), position) };
  }
}

function syntaxErrorPosition(source, transform) {
  try {
    transform(source, { transforms: [] });
    return null;
  } catch (err) {
    return errorPosition(err);
  }
}

// sucrase's message ends with a 1-based line and column: `(2:11)`.
const POSITION = /\s*\((\d+):(\d+)\)$/;

function errorPosition(err) {
  const m = err instanceof Error ? err.message.match(POSITION) : null;
  return m ? { line: Number(m[1]), column: Number(m[2]) } : null;
}

function errorMessage(err) {
  if (!(err instanceof Error)) return `SyntaxError: ${String(err)}`;
  return `SyntaxError: ${err.message.replace(POSITION, '')}`;
}

// `SyntaxError: msg (line:col)` + the source line and a caret, when the
// position is known (V8 alone can't place every error, e.g. a top-level
// `await`, which sucrase accepts).
function syntaxErrorReport(source, message, position) {
  if (!position) return message;
  const head = `${message} (${position.line}:${position.column})`;
  const text = source.split(/\r\n|\r|\n/)[position.line - 1];
  if (text === undefined) return head;
  const gutter = `${position.line} | `;
  const caretPad = ' '.repeat(gutter.length - 2) + '| ' + caretIndent(text, position.column - 1);
  return `${head}\n${gutter}${text}\n${caretPad}^`;
}

// Spaces up to a 0-based column, so the caret lands under it in a monospace font:
// tabs stay tabs, full-width characters (a common slip: 「（」「；」) become
// a full-width space.
function caretIndent(text, column) {
  return text
    .slice(0, column)
    .replace(/[^\t\u3000-\u30ff\u4e00-\u9fff\uff01-\uff60\uffe0-\uffe6]/g, ' ')
    .replace(/[^\t ]/g, '\u3000');
}
