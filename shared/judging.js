// Output comparison shared by the app server and the frontend (see README.md).
// The server's judgeSubmission() (server/src/lib/judge.ts) is the only place a
// verdict is computed; the frontend calls this for the teacher's verification
// panels so their 一致/不一致 matches what grading will decide.

// Strip each line's trailing whitespace and drop trailing blank lines.
function normalizeLines(s) {
  return s
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
}

// A FLOAT token's number: plain decimal / exponent notation only (Number()
// would also take 0x10 / 0b1 / 0o7 / ''), and nan / inf spelled any way the
// five languages print them.
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const SPECIAL = /^([+-]?)(nan|inf|infinity)$/i;
function parseNumber(token) {
  if (DECIMAL.test(token)) return Number(token);
  const m = SPECIAL.exec(token);
  if (!m) return null;
  if (m[2].toLowerCase() === 'nan') return NaN;
  return m[1] === '-' ? -Infinity : Infinity;
}

function numbersClose(a, b, tol) {
  if (Number.isNaN(a) || Number.isNaN(b)) return Number.isNaN(a) && Number.isNaN(b);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return a === b;
  const diff = Math.abs(a - b);
  return diff <= tol || diff <= tol * Math.max(Math.abs(a), Math.abs(b));
}

// The one definition of output equivalence. `EXACT` is the historical rule
// (trim the whole string, exact match); the others relax it in the ways
// numeric / free-form problems usually need.
export function compareOutput(expected, actual, cmp) {
  // Line endings never matter: a test case typed or loaded on Windows has
  // \r\n, a program's output \n (or the reverse).
  expected = expected.replace(/\r\n?/g, '\n');
  actual = actual.replace(/\r\n?/g, '\n');
  switch (cmp.mode) {
    case 'EXACT':
      return expected.trim() === actual.trim();
    case 'TRIM_TRAILING_WS':
      return normalizeLines(expected) === normalizeLines(actual);
    case 'IGNORE_BLANK_LINES': {
      const strip = (s) =>
        normalizeLines(s)
          .split('\n')
          .filter((line) => line.trim() !== '')
          .join('\n');
      return strip(expected) === strip(actual);
    }
    case 'IGNORE_CASE':
      return normalizeLines(expected).toLowerCase() === normalizeLines(actual).toLowerCase();
    case 'FLOAT': {
      const e = expected.trim().split(/\s+/).filter(Boolean);
      const a = actual.trim().split(/\s+/).filter(Boolean);
      if (e.length !== a.length) return false;
      for (let i = 0; i < e.length; i++) {
        const en = parseNumber(e[i]);
        const an = parseNumber(a[i]);
        if (en !== null && an !== null) {
          if (!numbersClose(en, an, cmp.floatTolerance)) return false;
        } else if (e[i] !== a[i]) {
          return false;
        }
      }
      return true;
    }
    default:
      return false;
  }
}
