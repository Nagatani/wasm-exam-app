# shared — code and types shared by the frontend and the app server

The frontend (`src/`, bundled by Vite) and the app server (`server/src/`) are
separate npm projects with no shared package. What both must agree on lives
here, once, instead of as hand-kept copies:

- `judging.js` / `judging.d.ts` — `compareOutput` (the output comparison the
  verdict is built on; the server's `judgeSubmission()` and the teacher's
  verification panels both call it) and the judging wire types
  (`PerTestCaseResult`, `OverallStatus`, `ComparisonMode`, `Language`, …).

Limits shared with the judge container live in
[`judge/runner/shared/limits.js`](../judge/runner/shared/limits.js) instead,
because the judge image only receives `judge/`.

Rules (the same as `judge/runner/shared`):
- Plain ES modules with a `.d.ts` beside each `.js`, no dependencies, no
  browser- or Node-only globals.
- The server is CommonJS and loads these files with Node's `require(esm)`
  (Node ≥ 22.12; hence `"type": "module"` in `package.json`). Import them with
  the `.js` extension from both sides.
- `server/Dockerfile` copies this directory into every stage that builds or
  runs code importing it.
- Database enums (`Language`, `ComparisonMode`, `SubmissionStatus`) are
  defined by Prisma; `server/test/typeParity.test.ts` checks that the unions
  here equal them.
