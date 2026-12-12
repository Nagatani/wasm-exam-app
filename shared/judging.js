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

function numbersClose(a, b, tol) {
  const diff = Math.abs(a - b);
  return diff <= tol || diff <= tol * Math.max(Math.abs(a), Math.abs(b));
}

// The one definition of output equivalence. `EXACT` is the historical rule
// (trim the whole string, exact match); the others relax it in the ways
// numeric / free-form problems usually need.
export function compareOutput(expected, actual, cmp) {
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
        const en = Number(e[i]);
        const an = Number(a[i]);
        if (Number.isFinite(en) && Number.isFinite(an)) {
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
