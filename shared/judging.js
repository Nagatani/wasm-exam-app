// Judging shared by the app server and the frontend (see README.md):
// compareOutput (output equivalence) and judgeSubmission (the verdict). The
// server's grading, previews and practice submits call judgeSubmission; the
// frontend calls these only for the teacher's verification panels and task
// preview, so what a teacher sees matches what grading decides.

import { isOutputOverLimit, storableText } from '../judge/runner/shared/output.js';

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

// Two whole numbers are a count, an index, a year …: the tolerance is for
// rounding, so it doesn't apply to them (`3` and `3.0` still match).
const INTEGER = /^[+-]?\d+$/;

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
        if (INTEGER.test(e[i]) && INTEGER.test(a[i])) {
          if (BigInt(e[i]) !== BigInt(a[i])) return false;
        } else if (en !== null && an !== null) {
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

const DEFAULT_COMPARISON = { mode: 'EXACT', floatTolerance: 1e-6 };

// Lines of an output, not counting trailing newlines.
function lineCount(text) {
  return text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').length;
}

// Non-revealing WA diagnosis: try each looser comparison mode (skipping
// whichever one `judgeSubmission` was already using — that one just failed)
// and report only the *category* of the closest one that would have passed,
// never the expected content. Checked in order of specificity — whitespace
// and case differences are checked before falling back to a generic
// "line count differs" structural signal, since e.g. IGNORE_BLANK_LINES can
// itself change the effective line count, so a raw line-count check alone
// would misdiagnose a blank-line difference as something else.
function computeWaHint(expected, actual, cmp) {
  const tryMode = (mode) =>
    mode !== cmp.mode && compareOutput(expected, actual, { mode, floatTolerance: cmp.floatTolerance });

  if (tryMode('TRIM_TRAILING_WS')) return '行末の空白や改行の違いの可能性があります。';
  if (tryMode('IGNORE_BLANK_LINES')) return '空行の有無や位置の違いの可能性があります。';
  if (tryMode('IGNORE_CASE')) return '大文字・小文字の違いの可能性があります。';
  // A program's output almost always ends with a newline and a stored
  // expected output doesn't: count lines without the trailing newlines, or
  // every wrong answer would get this hint.
  if (lineCount(expected) !== lineCount(actual)) {
    return '出力の行数が期待と異なります。';
  }
  return undefined;
}

// Each expected file beside what the program left under that name, compared
// like the output. Past the size limit it is never equal (it was cut).
export function compareFiles(expectedFiles, produced, comparison) {
  return expectedFiles.map(({ name, content: expected }) => {
    const raw = produced?.find((f) => f.name === name)?.content ?? null;
    const content = raw === null ? null : storableText(raw);
    const ok = content !== null && !isOutputOverLimit(content) && compareOutput(expected, content, comparison);
    return { name, content, ok };
  });
}

function fileHint(expectedFiles, files, cmp) {
  const wrong = files.find((f) => !f.ok);
  if (wrong.content === null) return `ファイル「${wrong.name}」が作られていません。`;
  if (isOutputOverLimit(wrong.content)) return `ファイル「${wrong.name}」が大きすぎます。`;
  const expected = expectedFiles.find((f) => f.name === wrong.name).content;
  return `ファイル「${wrong.name}」の内容が違います。${computeWaHint(expected, wrong.content, cmp) ?? ''}`;
}

const STAGE_TO_STATUS = { runtime_error: 'RE', tle: 'TLE', mle: 'MLE' };

// Overall status when the submission isn't a clean AC. `RE` isn't a
// `SubmissionStatus` value, so it rolls into `WA`; `TLE`/`MLE` are only
// reported when *every* failing test case agrees, otherwise the mix is `WA`.
function computeOverall(results) {
  // No test cases proves nothing: not AC (it would score full points).
  if (results.length === 0) return 'WA';
  if (results.every((r) => r.status === 'AC')) return 'AC';
  const failing = results.filter((r) => r.status !== 'AC');
  if (failing.length > 0 && failing.every((r) => r.status === 'TLE')) return 'TLE';
  if (failing.length > 0 && failing.every((r) => r.status === 'MLE')) return 'MLE';
  return 'WA';
}

// All-or-nothing on a clean AC by default; with `allowPartialCredit` the
// score is proportional to the fraction of test cases (sample + hidden alike)
// that individually passed, rounded to the nearest whole point — e.g. 3/4
// passing on a 10-point task scores 8, not 0. A compile failure never earns
// partial credit (judgeSubmission returns before this).
function computeScore(results, points, overallStatus, allowPartialCredit) {
  if (!allowPartialCredit) {
    return overallStatus === 'AC' ? points : 0;
  }
  if (results.length === 0) return 0;
  const passed = results.filter((r) => r.status === 'AC').length;
  return Math.round((points * passed) / results.length);
}

// The client reports what its compiled program printed for each test case's
// input, but never the verdict itself — on the server this function is the
// only place an AC/WA/CE/TLE/MLE determination is made, specifically so a
// student can't tamper with the client to submit a fabricated "AC" without
// the code actually producing the right output.
export function judgeSubmission(
  testCases,
  points,
  input,
  comparison = DEFAULT_COMPARISON,
  allowPartialCredit = false,
) {
  if (input.compileFailed) {
    return { overallStatus: 'CE', results: [], score: 0 };
  }

  const results = testCases.map((tc) => {
    const outcome = input.outcomes.find((o) => o.testCaseId === tc.id);
    if (!outcome) {
      return { testCaseId: tc.id, isSample: tc.isSample, status: 'WA', actualOutput: '' };
    }
    const timing = outcome.timeMs === undefined ? {} : { timeMs: outcome.timeMs };
    // The runners cleaned it already; the judge's C and Java output comes raw.
    const stdout = storableText(outcome.stdout);
    // Output past the shared limit is never compared (the runners already
    // report it as a runtime error; this also covers a client that doesn't).
    if (outcome.stage === 'success' && isOutputOverLimit(stdout)) {
      return { testCaseId: tc.id, isSample: tc.isSample, status: 'RE', actualOutput: '', ...timing };
    }
    if (outcome.stage !== 'success') {
      return {
        testCaseId: tc.id,
        isSample: tc.isSample,
        status: STAGE_TO_STATUS[outcome.stage],
        actualOutput: stdout,
        ...timing,
        ...(outcome.killed && { killed: true }),
      };
    }
    const outputMatched = compareOutput(tc.expectedOutput, stdout, comparison);
    const expectedFiles = tc.expectedFiles ?? [];
    const files = compareFiles(expectedFiles, outcome.files, comparison);
    const matched = outputMatched && files.every((f) => f.ok);
    const hint = matched
      ? undefined
      : outputMatched
        ? fileHint(expectedFiles, files, comparison)
        : computeWaHint(tc.expectedOutput, stdout, comparison);
    return {
      testCaseId: tc.id,
      isSample: tc.isSample,
      status: matched ? 'AC' : 'WA',
      actualOutput: stdout,
      hint,
      ...timing,
      ...(files.length > 0 && { files }),
    };
  });

  const overallStatus = computeOverall(results);
  return { overallStatus, results, score: computeScore(results, points, overallStatus, allowPartialCredit) };
}
