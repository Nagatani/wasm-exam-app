# shared — code and types shared by the frontend and the app server

The frontend (`src/`, bundled by Vite) and the app server (`server/src/`) are
separate npm projects with no shared package. What both must agree on lives
here, once, instead of as hand-kept copies:

- `judging.js` / `judging.d.ts` — `compareOutput` (the output comparison the
  verdict is built on; the teacher's verification panels call it too),
  `judgeSubmission` (the verdict: the server's grading, previews and practice
  submits, and the teacher's task preview) and the judging wire types
  (`PerTestCaseResult`, `OverallStatus`, `ComparisonMode`, `Language`,
  `JudgeVerdict`, …). It imports `judge/runner/shared/output.js` (the output
  limit).
- `scaffold.js` / `scaffold.d.ts` — `SCAFFOLD_TODO_MARK`, the mark a
  placeholder task made by ねらいから問題枠を作る carries where its statement
  is still to be written (the frontend writes it, the publish check counts it).
- `attemptSignals.js` / `attemptSignals.d.ts` — 気になる点: the marks (要確認 /
  支援), their limits and explanations. The server works them out
  (`server/src/lib/attemptSignals.ts`), the teacher's pages show and filter them; `signalKeys()`
  names what a 確認済み is stored as.
- `exportParts.js` / `exportParts.d.ts` — what a teacher may leave out of an
  exported exam file, and of an import: the pages offer it, the server drops it.
- `taskFiles.js` / `taskFiles.d.ts` — the input and expected files of a test
  case: which languages have them, the rules for names and sizes, and
  `withFiles` (files written into a text, where a page has room for one only).
- `studentNumber.js` / `studentNumber.d.ts` — the form of a 学籍番号 and
  `normalizeStudentNumber` (full-width → half-width), used by the roster
  reader and by every server route that takes one.

- `apiTypes.d.ts` — types only, no `.js`: the API responses that change most
  (results, practice stats, the teacher dashboard, the student's exam list).
  `Time` is `Date` on the server and the ISO string on the frontend. Add a
  response here when a field missed on one side would hurt.

Limits shared with the judge container live in
[`judge/runner/shared/limits.js`](../judge/runner/shared/limits.js) instead,
because the judge image only receives `judge/`.

Rules (the same as `judge/runner/shared`):
- Plain ES modules with a `.d.ts` beside each `.js`, no dependencies, no
  browser- or Node-only globals.
- Both sides are ES modules (`"type": "module"` in each `package.json`).
  Import these files with the `.js` extension from both sides.
- `server/Dockerfile` copies this directory into every stage that builds or
  runs code importing it.
- The database enums `Language`, `ComparisonMode` and `SubmissionStatus` hold
  exactly these unions' values; `server/test/integration/schema.test.ts`
  checks that against the database.
