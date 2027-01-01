import { after, before, beforeEach, describe, it } from 'node:test';
import { expect } from '../expect.ts';
import {
  createExam,
  draftBody,
  resetDb,
  signup,
  signupTeacher,
  startServer,
  stopServer,
  regradeAndWait,
  submitAndGrade,
  sql,
  count,
  one,
  all,
  update,
  examWithTasks,
} from '../integration/helpers.ts';
import {
  gradeCodeOnJudge,
  resetGradingQueue,
  resumePendingGrading,
  waitForGradingIdle,
} from '../../src/lib/grading.ts';
import { LANGUAGES } from '../../src/lib/language.ts';
import type { Submission, Task } from '../../src/lib/dbTypes.ts';
import { taskWithTestCases, withTestCases } from '../../src/lib/taskQueries.ts';
import { runOnJudge } from '../../src/lib/judgeClient.ts';

// A student's submissions, each with its task's position in the exam.
function submissionsWithTaskOrder(studentId: string) {
  return sql<(Submission & { taskOrder: number })[]>`
    SELECT s.*, t."order" AS "taskOrder" FROM submissions s JOIN tasks t ON t.id = s."taskId"
    WHERE s."studentId" = ${studentId}`;
}

// Real compile + run through the sandboxed judge container: Java for the
// preview/practice flow and check-solution, and — since 2026-09-26 — the
// server-side grading of every language (final submit / auto-finalize /
// regrade) with the browser's runtimes. Needs `docker compose up -d judge` —
// see test/judge/globalSetup.ts.

before(startServer);
after(stopServer);
beforeEach(async () => {
  resetGradingQueue();
  await resetDb();
});

const JAVA_SUM = `import java.util.Scanner;
public class Main {
  public static void main(String[] args) {
    Scanner s = new Scanner(System.in);
    System.out.println(s.nextInt() + s.nextInt());
  }
}`;
// JEP 512 (compact source file + instance main, standard since JDK 25) — the
// reason Java runs server-side at all (see CLAUDE.md).
const JAVA_COMPACT_SUM = `void main() {
  var s = new java.util.Scanner(System.in);
  System.out.println(s.nextInt() + s.nextInt());
}`;
const JAVA_WRONG = JAVA_SUM.replace('s.nextInt() + s.nextInt()', 's.nextInt() - s.nextInt()');
const JAVA_BROKEN = 'public class Main { public static void main(String[] a) { int x = } }';
const JAVA_LOOP = 'public class Main { public static void main(String[] a) { while (true) {} } }';
const JAVA_THROWS = 'public class Main { public static void main(String[] a) { throw new RuntimeException("x"); } }';

const C_SUM = `#include <stdio.h>
int main(void) { int a, b; scanf("%d %d", &a, &b); printf("%d\\n", a + b); return 0; }`;
const JS_SUM = "const [a, b] = readline().split(' ').map(Number);\nprint(a + b);";
const TS_SUM = "const [a, b]: number[] = readline().split(' ').map(Number);\nconsole.log(a + b);";
const PY_SUM = 'a, b = map(int, input().split())\nprint(a + b)';

async function javaSetup(opts: Parameters<typeof createExam>[1] = {}) {
  const { client: teacher } = await signupTeacher();
  const { client: student, userId: studentId } = await signup('s001');
  const exam = await createExam(teacher, { ...opts, tasks: opts.tasks ?? [{ language: 'JAVA' }] });
  // 実行 needs an in-progress attempt (starting again later is idempotent).
  await student.post(`/api/student/exams/${exam.examId}/attempts`);
  return { teacher, student, studentId, ...exam };
}

describe('Java: preview run', () => {
  const cases: [string, string, string][] = [
    ['classic Main', JAVA_SUM, 'AC'],
    ['compact source file (JEP 512)', JAVA_COMPACT_SUM, 'AC'],
    ['wrong answer', JAVA_WRONG, 'WA'],
    ['compile error', JAVA_BROKEN, 'CE'],
  ];
  for (const [name, code, expected] of cases) {
    it(`${name} → ${expected}`, async () => {
      const { student, tasks } = await javaSetup();
      const res = await student.post(`/api/student/tasks/${tasks[0].id}/run`, { code });
      expect(res.status).toBe(200);
      expect(res.body.verdict.overallStatus).toBe(expected);
      if (expected === 'CE') expect(res.body.compileStderr).toContain('Main.java');
      expect(await count('submissions')).toBe(0);
    });
  }

  it('IO.readln() reads a last line that has no trailing newline', async () => {
    // DEFAULT_CASES inputs ('1 2', '10 20') end without a newline; JDK 24's
    // IO.readln() returned null for them, JDK 25's reads them.
    const code = `void main() {
    String[] p = IO.readln().trim().split(" ");
    IO.println(Integer.parseInt(p[0]) + Integer.parseInt(p[1]));
}`;
    const { student, tasks } = await javaSetup();
    const res = await student.post(`/api/student/tasks/${tasks[0].id}/run`, { code });
    expect(res.body.verdict.overallStatus).toBe('AC');
  });

  it('an infinite loop → TLE (per-test time limit honoured)', async () => {
    const { teacher, student, tasks } = await javaSetup();
    for (const id of tasks[0].testCaseIds) {
      await teacher.patch(`/api/test-cases/${id}`, { timeLimitMs: 500 });
    }
    const res = await student.post(`/api/student/tasks/${tasks[0].id}/run`, { code: JAVA_LOOP });
    expect(res.body.verdict.overallStatus).toBe('TLE');
  });

  it('reports each test case’s run time measured in the judge', async () => {
    const { student, tasks } = await javaSetup();
    const res = await student.post(`/api/student/tasks/${tasks[0].id}/run`, { code: JAVA_SUM });
    expect(res.body.verdict.overallStatus).toBe('AC');
    for (const r of res.body.verdict.results as { timeMs?: number }[]) {
      expect(r.timeMs).toEqual(expect.any(Number));
      expect(r.timeMs).toBeGreaterThan(0); // includes JVM startup
      expect(r.timeMs).toBeLessThan(15_000);
    }
  });

  it('an uncaught exception → per-test RE, overall WA', async () => {
    const { student, tasks } = await javaSetup();
    const res = await student.post(`/api/student/tasks/${tasks[0].id}/run`, { code: JAVA_THROWS });
    expect(res.body.verdict.overallStatus).toBe('WA');
    expect(res.body.verdict.results.map((r: { status: string }) => r.status)).toEqual(['RE', 'RE']);
    // The exception reaches the student's page (and its AI error explanation).
    const stderr = Object.values(res.body.runtimeStderr as Record<string, string>);
    expect(stderr.length).toBe(2);
    for (const text of stderr) {
      expect(text).toContain('java.lang.RuntimeException: x');
      expect(text).toContain('Main.java:1');
    }
  });
});

describe('a program killed from outside', () => {
  it('is run again, then reported as killed; a plain failing exit is not', async () => {
    const tests = [{ id: 'a', stdin: '', timeLimitMs: 2000, memoryLimitMb: 128 }];
    const killed = await runOnJudge({ language: 'JAVA', code: 'void main() { System.exit(137); }', tests });
    expect(killed.results[0]).toMatchObject({ exitCode: 137, killed: true });
    const failed = await runOnJudge({ language: 'JAVA', code: 'void main() { System.exit(3); }', tests });
    expect(failed.results[0].exitCode).toBe(3);
    expect(failed.results[0].killed).toBe(undefined);
  });
});

describe('a program that takes too much memory or prints control characters', () => {
  const tests = ['a', 'x', 'b'].map((stdin) => ({ id: stdin, stdin, timeLimitMs: 2000, memoryLimitMb: 128 }));

  it('JS: a Map that outgrows the heap fails its own test only', async () => {
    const code = `if (readline() === 'x') { const m = new Map(); let i = 0; while (true) m.set(i++, i); }
print('ok');`;
    const { results } = await runOnJudge({ language: 'JS', code, tests });
    expect(results.map((r) => [r.id, r.exitCode === 0, r.stdout.trim()])).toEqual([
      ['a', true, 'ok'],
      ['x', false, ''],
      ['b', true, 'ok'],
    ]);
  });

  it('Python: an endless list is a MemoryError (MLE), before the container runs out', async () => {
    const code = `if input() == 'x':
    a = []
    while True:
        a.append(len(a))
print('ok')`;
    const { results } = await runOnJudge({ language: 'PYTHON', code, tests });
    expect(results.map((r) => [r.id, r.oom, r.stdout.trim()])).toEqual([
      ['a', false, 'ok'],
      ['x', true, ''],
      ['b', false, 'ok'],
    ]);
    expect(results[1].stderr).toContain('MemoryError');
  });

  it('60,000 control characters per test come back whole (six bytes each in JSON)', async () => {
    const { results } = await runOnJudge({ language: 'JS', code: "print('\\x07'.repeat(60000));", tests });
    expect(results.map((r) => r.stdout.trimEnd().length)).toEqual([60_000, 60_000, 60_000]);
  });
});

describe('C: long double', () => {
  it('scanf / printf with %Lf work as in the browser', async () => {
    const code = `#include <stdio.h>
int main(void) { long double x; scanf("%Lf", &x); printf("%.3Lf\\n", x * 2); return 0; }`;
    const { results } = await runOnJudge({
      language: 'C',
      code,
      tests: [{ id: 'a', stdin: '1.25', timeLimitMs: 2000, memoryLimitMb: 128 }],
    });
    expect(results[0]).toMatchObject({ exitCode: 0, stdout: '2.500\n' });
  });
});

describe('Java: final submit and auto-finalize', () => {
  it('final submit compiles and runs the saved draft server-side', async () => {
    const { student, studentId, examId, tasks } = await javaSetup({
      tasks: [{ language: 'JAVA', points: 10 }, { language: 'JAVA', points: 5 }],
    });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(JAVA_SUM));
    await student.put(`/api/student/tasks/${tasks[1].id}/draft`, draftBody(JAVA_WRONG));
    const result = await submitAndGrade(student, examId);
    expect(result.perTask.map((p: { status: string }) => p.status)).toEqual(['AC', 'WA']);
    expect(result.attempt.score).toBe(10);
    const subs = await sql<Submission[]>`SELECT * FROM submissions WHERE "studentId" = ${studentId} ORDER BY score DESC`;
    expect(subs.map((s) => [s.language, s.code === JAVA_SUM])).toEqual([
      ['JAVA', true],
      ['JAVA', false],
    ]);
  });

  it('an expired attempt with a Java draft is auto-finalized by actually running it', async () => {
    const { student, studentId, examId, tasks } = await javaSetup({ timeLimitMinutes: 30 });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(JAVA_SUM));
    await update('exam_attempts', { studentId }, { startedAt: new Date(Date.now() - 31 * 60_000) });
    expect((await student.get(`/api/student/exams/${examId}/attempt`)).status).toBe(409);
    await waitForGradingIdle();
    const attempt = await one('exam_attempts', { studentId });
    expect(attempt).toMatchObject({ status: 'SUBMITTED', score: 10 });
  });
});

describe('Java: practice mode', () => {
  it('submit runs on the judge and is recorded in the history', async () => {
    const { student, tasks } = await javaSetup({ mode: 'PRACTICE' });
    const res = await student.post(`/api/student/practice/tasks/${tasks[0].id}/submit`, { code: JAVA_SUM });
    expect(res.status).toBe(201);
    expect(res.body.verdict.overallStatus).toBe('AC');
    const history = (await student.get(`/api/student/practice/tasks/${tasks[0].id}/submissions`)).body.submissions;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ overallStatus: 'AC', code: JAVA_SUM });
  });
});

describe('teacher: check-solution (Java)', () => {
  it('returns raw stdout per test case without persisting anything', async () => {
    const { teacher, tasks } = await javaSetup({ publish: false });
    const res = await teacher.post(`/api/tasks/${tasks[0].id}/check-solution`, { code: JAVA_SUM });
    expect(res.status).toBe(200);
    expect(res.body.compileFailed).toBe(false);
    expect(res.body.outcomes.map((o: { stage: string; stdout: string }) => [o.stage, o.stdout.trim()])).toEqual([
      ['success', '3'],
      ['success', '30'],
    ]);
    const broken = await teacher.post(`/api/tasks/${tasks[0].id}/check-solution`, { code: JAVA_BROKEN });
    expect(broken.body.compileFailed).toBe(true);
    expect(await count('submissions')).toBe(0);
  });

  it('runs against ad-hoc inputs (AI作問サポート draft) even with no saved test cases', async () => {
    const { teacher, tasks } = await javaSetup({ publish: false });
    await sql`DELETE FROM test_cases`;
    const url = `/api/tasks/${tasks[0].id}/check-solution`;
    expect((await teacher.post(url, { code: JAVA_SUM })).status).toBe(400); // no test cases, no inputs
    const res = await teacher.post(url, { code: JAVA_SUM, inputs: ['2 5', '100 -1'] });
    expect(res.status).toBe(200);
    expect(res.body.outcomes.map((o: { testCaseId: string; stdout: string }) => [o.testCaseId, o.stdout.trim()])).toEqual([
      ['0', '7'],
      ['1', '99'],
    ]);
    expect(await count('test_cases')).toBe(0);
  });

  it('a failed run carries its stderr (the auto-repair shows it to the model); a successful one none', async () => {
    const { teacher, tasks } = await javaSetup({ publish: false });
    const url = `/api/tasks/${tasks[0].id}/check-solution`;
    const failed = await teacher.post(url, { code: JAVA_THROWS, inputs: ['1 2'] });
    expect(failed.body.outcomes[0].stage).toBe('runtime_error');
    expect(failed.body.outcomes[0].stderr).toContain('java.lang.RuntimeException: x');
    const ok = await teacher.post(url, { code: JAVA_SUM, inputs: ['1 2'] });
    expect(ok.body.outcomes[0].stderr).toBe(undefined);
    const endless = 'void main() { while (true) {} }';
    expect((await teacher.post(url, { code: endless, inputs: ['1'] })).body.outcomes[0].stage).toBe('tle');
  });
});

// The regrade logic doesn't depend on the language (every language's grading
// on the judge is covered below); one real run end to end is enough here.
describe('teacher: regrade', () => {
  it('a corrected test case is applied to existing submissions (Java)', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId: studentId } = await signup('s001');
    const { examId, tasks } = await createExam(teacher, { tasks: [{ language: 'JAVA', points: 10 }] });
    const t = tasks[0];
    // Teacher typo: expected "31" instead of "30".
    await teacher.patch(`/api/test-cases/${t.testCaseIds[1]}`, { expectedOutput: '31' });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${t.id}/draft`, draftBody(JAVA_SUM));
    await submitAndGrade(student, examId);
    expect((await one('submissions', { studentId })).overallStatus).toBe('WA');

    await teacher.patch(`/api/test-cases/${t.testCaseIds[1]}`, { expectedOutput: '30' });
    const job = await regradeAndWait(teacher, `/api/tasks/${t.id}/regrade`, examId);
    expect(job).toMatchObject({ regraded: 1, failures: [] });
    expect(job.changes).toHaveLength(1);
    expect(await one('submissions', { studentId })).toMatchObject({
      overallStatus: 'AC',
      score: 10,
    });
    // The attempt total is recomputed too.
    expect((await one('exam_attempts', { studentId })).score).toBe(10);
    // Regrading again with nothing changed reports no changes.
    expect(await regradeAndWait(teacher, `/api/tasks/${t.id}/regrade`, examId)).toMatchObject({
      regraded: 1,
      changes: [],
    });
  });
});

describe('server-side grading (all languages, browser-equal runtimes)', () => {
  it('grades every language from the saved drafts after a final submit', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, studentId } = await signup('s001').then((r) => ({ client: r.client, studentId: r.userId }));
    const { examId, tasks } = await createExam(teacher, {
      tasks: [
        { language: 'C', points: 10 },
        { language: 'JS', points: 10 },
        { language: 'TS', points: 10 },
        { language: 'PYTHON', points: 10 },
        { language: 'PYTHON', points: 7 }, // wrong answer
        { language: 'JS', points: 3 }, // never drafted → 未提出
      ],
    });
    await student.post(`/api/student/exams/${examId}/attempts`);
    const drafts = [C_SUM, JS_SUM, TS_SUM, PY_SUM, 'print(0)'];
    for (const [i, code] of drafts.entries()) {
      await student.put(`/api/student/tasks/${tasks[i].id}/draft`, draftBody(code));
    }
    const before = Date.now();
    const submit = await student.post(`/api/student/exams/${examId}/submit`);
    expect(submit.status).toBe(202);
    // Locked immediately (submit time = the click), result pending.
    const attempt = await one('exam_attempts', { studentId });
    expect(attempt.status).toBe('GRADING');
    expect(attempt.submittedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    await waitForGradingIdle();
    const result = (await student.get(`/api/student/exams/${examId}/result`)).body;
    expect(result.perTask.map((p: { status: string | null }) => p.status)).toEqual(['AC', 'AC', 'AC', 'AC', 'WA', null]);
    expect(result.attempt.score).toBe(40);
    // The browser never reported anything; the teacher sees the judge's output.
    const subs = await all('submissions', { studentId });
    expect(subs).toHaveLength(5);
  });

  it('C runs as wasm32-wasi like the browser (long and pointers are 4 bytes)', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student } = await signup('s001');
    const { examId, tasks } = await createExam(teacher, {
      tasks: [{ language: 'C', points: 10, cases: [['', '4 4 16', true]] }],
    });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(
      `/api/student/tasks/${tasks[0].id}/draft`,
      draftBody('#include <stdio.h>\nint main(void){ printf("%zu %zu %zu\\n", sizeof(long), sizeof(void*), sizeof(long double)); return 0; }'),
    );
    const result = await submitAndGrade(student, examId);
    expect(result.perTask[0].status).toBe('AC');
  });

  it('uses the browser-equal limits and verdicts: TLE, RE, MLE', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId: studentId } = await signup('s001');
    const { examId, tasks } = await createExam(teacher, {
      tasks: [
        { language: 'JS', cases: [['', 'x', true]] },
        { language: 'PYTHON', cases: [['', 'x', true]] },
        { language: 'PYTHON', cases: [['', 'x', true]] },
        { language: 'C', cases: [['', 'x', true]] },
      ],
    });
    await student.post(`/api/student/exams/${examId}/attempts`);
    const drafts = ['for (;;) {}', 'raise ValueError("boom")', 'x = [0] * (10 ** 9)', '#include <stdlib.h>\nint main(void){ abort(); }'];
    for (const [i, code] of drafts.entries()) {
      await student.put(`/api/student/tasks/${tasks[i].id}/draft`, draftBody(code));
    }
    const result = await submitAndGrade(student, examId);
    // Per-test RE rolls into an overall WA (as in the browser flow).
    expect(result.perTask.map((p: { status: string }) => p.status)).toEqual(['TLE', 'WA', 'MLE', 'WA']);
    const subs = await submissionsWithTaskOrder(studentId);
    const byOrder = new Map(subs.map((s) => [s.taskOrder, s.results as Array<{ status: string; timeMs?: number }>]));
    expect(byOrder.get(0)![0].status).toBe('TLE');
    expect(byOrder.get(0)![0].timeMs).toBeGreaterThanOrEqual(10_000); // the browser's 10s JS limit
    expect(byOrder.get(1)![0].status).toBe('RE');
    expect(byOrder.get(3)![0].status).toBe('RE');
  });

  it('output up to the shared limit is compared; past it is RE in every language', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId: studentId } = await signup('s001');
    const fits = 'x'.repeat(60_000);
    const programs: Array<['JAVA' | 'JS' | 'PYTHON' | 'C', number]> = [
      ['JAVA', 60_000],
      ['JS', 60_000],
      ['JAVA', 70_000],
      ['JS', 70_000],
      ['PYTHON', 70_000],
      ['C', 70_000],
    ];
    const code = (lang: string, n: number) =>
      lang === 'JAVA'
        ? `void main() { IO.print("x".repeat(${n})); }`
        : lang === 'JS'
          ? `write('x'.repeat(${n}));`
          : lang === 'PYTHON'
            ? `print('x' * ${n}, end='')`
            : `#include <stdio.h>\nint main(void){ for (int i = 0; i < ${n}; i++) putchar('x'); return 0; }`;
    const { examId, tasks } = await createExam(teacher, {
      tasks: programs.map(([language]) => ({ language, cases: [['', fits, true]] as [string, string, boolean][] })),
    });
    await student.post(`/api/student/exams/${examId}/attempts`);
    for (const [i, [lang, n]] of programs.entries()) {
      await student.put(`/api/student/tasks/${tasks[i].id}/draft`, draftBody(code(lang, n)));
    }
    const result = await submitAndGrade(student, examId);
    expect(result.perTask.map((p: { status: string }) => p.status)).toEqual(['AC', 'AC', 'WA', 'WA', 'WA', 'WA']);
    const subs = await submissionsWithTaskOrder(studentId);
    for (const s of subs.filter((x) => x.taskOrder >= 2)) {
      expect((s.results as Array<{ status: string }>)[0].status).toBe('RE');
    }
  });

  it('Python sys.exit(): 0 / no status is a normal end, a failure status is RE (as in the other languages)', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId: studentId } = await signup('s001');
    const programs = [
      'import sys\nprint("x")\nsys.exit()',
      'import sys\nprint("x")\nsys.exit(0)',
      'import sys\nprint("x")\nsys.exit(1)',
      'print("x")\nexit("bad input")',
    ];
    const { examId, tasks } = await createExam(teacher, {
      tasks: programs.map(() => ({ language: 'PYTHON' as const, cases: [['', 'x', true]] as [string, string, boolean][] })),
    });
    await student.post(`/api/student/exams/${examId}/attempts`);
    for (const [i, code] of programs.entries()) {
      await student.put(`/api/student/tasks/${tasks[i].id}/draft`, draftBody(code));
    }
    const result = await submitAndGrade(student, examId);
    expect(result.perTask.map((p: { status: string }) => p.status)).toEqual(['AC', 'AC', 'WA', 'WA']);
    const subs = await submissionsWithTaskOrder(studentId);
    const byOrder = new Map(subs.map((s) => [s.taskOrder, s.results as Array<{ status: string; actualOutput?: string }>]));
    expect(byOrder.get(2)![0].status).toBe('RE');
    expect(byOrder.get(3)![0].status).toBe('RE');
  });

  it('an attempt left in GRADING (server restart) is picked up again on startup', async () => {
    const { client: teacher } = await signupTeacher();
    const { client: student, userId: studentId } = await signup('s001');
    const { examId, tasks } = await createExam(teacher, { tasks: [{ language: 'JS', points: 10 }] });
    await student.post(`/api/student/exams/${examId}/attempts`);
    await student.put(`/api/student/tasks/${tasks[0].id}/draft`, draftBody(JS_SUM));
    // Simulate a crash right after the submit locked the attempt.
    await update('exam_attempts', { studentId }, { status: 'GRADING', submittedAt: new Date() });
    expect(await resumePendingGrading()).toBe(1);
    await waitForGradingIdle();
    expect(await one('exam_attempts', { studentId })).toMatchObject({
      status: 'SUBMITTED',
      score: 10,
    });
  });
});

// A student program can start a process that outlives it (every program runs
// as the same user in the one judge container). The judge kills such
// leftovers once the job process ends, so they can't run on into another
// student's grading.
describe('files a program writes', () => {
  const run = (code: string, ids: string[]) =>
    runOnJudge({ language: 'JAVA', code, tests: ids.map((id) => ({ id, stdin: '', timeLimitMs: 10_000, memoryLimitMb: 128 })) });

  it('are gone before the next test case', async () => {
    const { results } = await run(
      `import java.nio.file.*;
void main() throws Exception {
  IO.println(Files.exists(Path.of("left.txt")));
  Files.writeString(Path.of("left.txt"), "x");
}`,
      ['a', 'b'],
    );
    expect(results.map((r) => r.stdout.trim())).toEqual(['false', 'false']);
  });

  it('are in an otherwise empty folder with the test case’s own, and read back without following links', async () => {
    const code = `import java.nio.file.*;
void main() throws Exception {
  IO.println(String.join(",", new java.io.File(".").list()));
  var in = Files.readString(Path.of("data/in.txt"));
  Files.writeString(Path.of("out.txt"), in.toUpperCase());
  Files.createSymbolicLink(Path.of("link.txt"), Path.of("/etc/passwd"));
  Files.createSymbolicLink(Path.of("etc"), Path.of("/etc"));
  // None of this may get in the way of the next test case.
  for (var f : new String[] { "data", ".", ".." }) { new java.io.File(f).setWritable(false); }
}`;
    const test = (id: string, content: string) => ({
      id, stdin: '', timeLimitMs: 5_000, memoryLimitMb: 128,
      files: [{ name: 'data/in.txt', content }], collect: ['out.txt', 'link.txt', 'etc/passwd', 'none'],
    });
    const { results } = await runOnJudge({ code, tests: [test('a', 'abc\n'), test('b', 'é')] });
    const nothing = ['link.txt', 'etc/passwd', 'none'].map((name) => ({ name, content: null }));
    expect(results.map((r) => [r.stdout, r.exitCode, r.files])).toEqual([
      ['data\n', 0, [{ name: 'out.txt', content: 'ABC\n' }, ...nothing]],
      ['data\n', 0, [{ name: 'out.txt', content: 'É' }, ...nothing]],
    ]);
  });

  it('too many of them end the program, and nobody else’s compile fails meanwhile', async () => {
    const filling = run(
      `import java.nio.file.*;
void main() throws Exception {
  byte[] b = new byte[8 << 20];
  for (int i = 0; ; i++) { try { Files.write(Path.of("f" + i), b); } catch (java.io.IOException e) { Thread.sleep(5); } }
}`,
      ['a', 'b', 'c'],
    );
    const others = [];
    for (let i = 0; i < 6; i++) others.push(await run('void main() { IO.println("ok"); }', ['x']));
    expect(others.map((o) => [o.compile.stderr, o.results[0]?.stdout.trim()])).toEqual(others.map(() => ['', 'ok']));
    const { results } = await filling;
    expect(results.map((r) => [r.exitCode, r.timedOut])).toEqual([[137, false], [137, false], [137, false]]);
    expect(results[0]!.stderr).toContain('大きすぎるファイル');
  });
});

describe('files of a Python program', () => {
  it('start with the test case’s own only, whatever the program before did, and are read back', async () => {
    const code = `import os
print(sorted(os.listdir(".")), os.listdir("/tmp"), os.getcwd())
import data.helper
from pathlib import Path
Path("out.txt").write_text(Path("data/in.txt").read_text().upper() + data.helper.X)
unclosed = open("late.txt", "w")
unclosed.write("x")
os.symlink("/dev/zero", "zero")
open("/tmp/t", "w").close()
open("locked", "w").close()
os.mkdir("sub")
open("sub/f", "w").close()
for name in ("locked", "sub", "data", "."):
    os.chmod(name, 0)
os.chmod(".", 0o500)
os.chdir("/")`;
    const test = (id: string, content: string) => ({
      id, stdin: '', timeLimitMs: 2000, memoryLimitMb: 128, collect: ['out.txt', 'late.txt', 'zero', 'sub', 'none'],
      files: [{ name: 'data/in.txt', content }, { name: 'data/helper.py', content: `X = "${id}"` }],
    });
    const { results } = await runOnJudge({ language: 'PYTHON', code, tests: [test('a', 'あb\n'), test('b', 'é')] });
    const rest = [{ name: 'late.txt', content: 'x' }, ...['zero', 'sub', 'none'].map((name) => ({ name, content: null }))];
    const first = "['data'] [] /home/pyodide\n";
    expect(results.map((r) => [r.stderr, r.stdout, r.files])).toEqual([
      ['', first, [{ name: 'out.txt', content: 'あB\na' }, ...rest]],
      ['', first, [{ name: 'out.txt', content: 'Éb' }, ...rest]],
    ]);
  });

  it('a long one is cut at the output limit', async () => {
    const { results } = await runOnJudge({
      language: 'PYTHON', code: 'open("a", "w").write("x" * 65536)\nopen("b", "w").write("x" * 65537)',
      tests: [{ id: 'a', stdin: '', timeLimitMs: 2000, memoryLimitMb: 128, collect: ['a', 'b'] }],
    });
    expect(results[0]!.files!.map((f) => f.content!.length > 65536)).toEqual([false, true]);
  });
});

describe('files of a C program', () => {
  it('start with the test case’s own only, whatever the program before did, and are read back', async () => {
    const code = `#include <stdio.h>
#include <sys/stat.h>
#include <unistd.h>
int main(void) {
  char line[100];
  FILE *in = fopen("data/in.txt", "r"), *out = fopen("out.txt", "wx"), *tmp = fopen("/tmp/t", "wx");
  printf("%d %d %d %d\\n", in != NULL, out != NULL, tmp != NULL, fopen("none.txt", "r") == NULL);
  printf("%d %d\\n", fopen("/etc/passwd", "r") == NULL, fopen("../../main.wasm", "r") == NULL);
  while (fgets(line, sizeof line, in)) fprintf(out, "> %s", line);
  fclose(out);
  out = fopen("/workspace/out.txt", "a");
  fputs("end", out);
  symlink("out.txt", "link");
  mkdir("sub", 0);
  fputs("x", fopen("late.txt", "w"));
  return 0;
}`;
    const test = (id: string, content: string) => ({
      id, stdin: '', timeLimitMs: 2000, memoryLimitMb: 128, collect: ['out.txt', 'late.txt', 'link', 'sub', 'none'],
      files: [{ name: 'data/in.txt', content }],
    });
    const { compile, results } = await runOnJudge({ language: 'C', code, tests: [test('a', 'あ\n2\n'), test('b', 'é\n')] });
    expect(compile.ok).toBe(true);
    const rest = [{ name: 'late.txt', content: 'x' }, ...['link', 'sub', 'none'].map((name) => ({ name, content: null }))];
    expect(results.map((r) => [r.stdout, r.exitCode, r.files])).toEqual([
      ['1 1 1 1\n1 1\n', 0, [{ name: 'out.txt', content: '> あ\n> 2\nend' }, ...rest]],
      ['1 1 1 1\n1 1\n', 0, [{ name: 'out.txt', content: '> é\nend' }, ...rest]],
    ]);
  });
});

describe('files of a JS / TS program', () => {
  it('start with the test case’s own only, never reach the container’s, and are read back', async () => {
    const code = `const seen = [fs.existsSync('left.txt'), fs.existsSync('/etc/passwd'), fs.existsSync('../jsWorker.mjs'), typeof require, typeof process];
print(seen.join(' '));
fs.writeFileSync('out.txt', fs.readFileSync('data/in.txt', 'utf8').toUpperCase());
fs.appendFileSync('left.txt', 'x');`;
    const test = (id: string, content: string) => ({
      id, stdin: '', timeLimitMs: 2000, memoryLimitMb: 128, collect: ['out.txt', 'none'], files: [{ name: 'data/in.txt', content }],
    });
    for (const language of ['JS', 'TS'] as const) {
      const { compile, results } = await runOnJudge({ language, code, tests: [test('a', 'あb\n'), test('b', 'é')] });
      expect(compile.ok).toBe(true);
      expect(results.map((r) => [r.stderr, r.stdout, r.files])).toEqual(
        ['あB\n', 'É'].map((content) => ['', 'false false false undefined undefined\n', [{ name: 'out.txt', content }, { name: 'none', content: null }]]),
      );
    }
  });
});

describe('Python streams and exit', () => {
  it('bytes, file descriptor 0 and what runs at exit belong to the right test case', async () => {
    const code = [
      'import atexit, sys',
      'class A:',
      '    def __del__(self):',
      '        print("del", self.text)',
      'a = A()',
      'a.text = open(0).read().strip() if sys.stdin.buffer.peek(1)[:1] == b"f" else sys.stdin.buffer.readline().decode().strip()',
      'atexit.register(lambda: print("bye", a.text))',
      'sys.stdout.buffer.write("始め\\n".encode())',
      'print("end")',
    ].join('\n');
    const limits = { timeLimitMs: 2000, memoryLimitMb: 128 };
    const tests = ['line 1\n', 'fd 2\n', 'line 3\n'].map((stdin, i) => ({ id: String(i), stdin, ...limits }));
    const { results } = await runOnJudge({ language: 'PYTHON', code, tests });
    expect(results.map((r) => r.stdout)).toEqual(
      ['line 1', 'fd 2', 'line 3'].map((text) => `始め\nend\nbye ${text}\ndel ${text}\n`),
    );
  });
});

describe('what a Python program changes of the interpreter', () => {
  it('is back to normal for the next test case', async () => {
    const { results } = await runOnJudge({
      language: 'PYTHON',
      code: `import builtins, sys
from decimal import Decimal, getcontext
print(Decimal(1) / 3, sys.get_int_max_str_digits(), len("ab"), hasattr(builtins, "extra"))
getcontext().prec = 5
sys.set_int_max_str_digits(0)
builtins.extra = 1
builtins.len = None
builtins.__import__ = None
`,
      tests: ['a', 'b'].map((id) => ({ id, stdin: '', timeLimitMs: 10_000, memoryLimitMb: 128 })),
    });
    const fresh = '0.3333333333333333333333333333 4300 2 False';
    expect(results.map((r) => [r.stdout.trim(), r.exitCode])).toEqual([[fresh, 0], [fresh, 0]]);
  });
});

describe('processes a program leaves behind', () => {
  const JAVA_LEAVES_SLEEP = `void main() throws Exception {
  new ProcessBuilder("sleep", "300").start();
  System.out.println("started");
}`;
  // Counts `sleep` processes anywhere in the container.
  const JAVA_COUNTS_SLEEP = `void main() {
  System.out.println(ProcessHandle.allProcesses()
      .filter(h -> h.info().command().map(c -> c.endsWith("/sleep")).orElse(false))
      .count());
}`;

  // (Java is the language that can do this: C runs as wasm, and JS/TS/Python
  // end with their synchronous code, before an import() could resolve.)
  it('a background process started from Java is gone before the next grading', async () => {
    const { client: teacher } = await signupTeacher();
    await createExam(teacher, {
      publish: false,
      tasks: [
        { language: 'JAVA', cases: [['', 'started', true]] },
        { language: 'JAVA', cases: [['', '0', true]] },
      ],
    });
    const tasks = await withTestCases(sql, await sql<Task[]>`SELECT * FROM tasks ORDER BY "order"`);
    const left = await gradeCodeOnJudge(tasks[0], tasks[0].testCases, JAVA_LEAVES_SLEEP);
    expect(left.results[0].actualOutput.trim()).toBe('started');
    const next = await gradeCodeOnJudge(tasks[1], tasks[1].testCases, JAVA_COUNTS_SLEEP);
    expect(next.results[0].actualOutput.trim()).toBe('0');
  });
});

// judge/sandbox.c: every program runs as the judge's own user, so without it
// one could stop the judge, change its memory or read other jobs.
describe('a program is shut off from the judge and the other jobs', () => {
  const JAVA_PROBES = `import java.nio.file.*;
String attempt(String name, java.util.concurrent.Callable<Boolean> action) {
  try { return name + (action.call() ? " ALLOWED" : " denied"); } catch (Exception e) { return name + " denied"; }
}
void main() throws Exception {
  long self = ProcessHandle.current().pid();
  var others = ProcessHandle.allProcesses().filter(p -> p.pid() != self).toList();
  IO.println(others.isEmpty() ? "sees no processes" : "sees processes");
  IO.println(attempt("signal", () -> others.stream().filter(p -> p.pid() != 1).anyMatch(ProcessHandle::destroyForcibly)));
  IO.println(attempt("memory", () -> others.stream().anyMatch(p -> {
    try (var f = new java.io.RandomAccessFile("/proc/" + p.pid() + "/mem", "r")) { return true; } catch (Exception e) { return false; }
  })));
  IO.println(attempt("jobs", () -> { try (var d = Files.list(Path.of("/work"))) { return true; } }));
  IO.println(attempt("tmp", () -> { Files.writeString(Path.of("/tmp/leftover"), "x"); return true; }));
  IO.println(attempt("connect", () -> { try (var s = new java.net.Socket("127.0.0.1", 8080)) { return true; } }));
  var temp = Files.createTempFile("a", "b");
  Files.writeString(temp, "temp file ok");
  IO.println(Files.readString(temp));
  IO.println(new String(new ProcessBuilder("/bin/echo", "child ok").start().getInputStream().readAllBytes()).trim());
}`;

  it('no signals, memory, other files or connections — while its own files and children work', async () => {
    const expected = [
      'sees processes', 'signal denied', 'memory denied', 'jobs denied', 'tmp denied', 'connect denied',
      'temp file ok', 'child ok',
    ].join('\n');
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, {
      publish: false,
      tasks: [{ language: 'JAVA', cases: [['', expected, true]] }],
    });
    const task = (await taskWithTestCases(sql, exam.tasks[0].id))!;
    const verdict = await gradeCodeOnJudge(task, task.testCases, JAVA_PROBES);
    expect(verdict.results[0].actualOutput.trim()).toBe(expected);
  });
});

describe('stdin is passed through unchanged for C (browser parity)', () => {
  it('a C program sees exactly the bytes of the input (no newline appended)', async () => {
    const { client: teacher } = await signupTeacher();
    const exam = await createExam(teacher, {
      publish: false,
      tasks: [{ language: 'C', cases: [['1 2', '3', true]] }],
    });
    const task = (await taskWithTestCases(sql, exam.tasks[0].id))!;
    const countBytes = '#include <stdio.h>\nint main(void) { int n = 0; while (getchar() != EOF) n++; printf("%d\\n", n); return 0; }';
    const verdict = await gradeCodeOnJudge(task, task.testCases, countBytes);
    expect(verdict.overallStatus).toBe('AC');
  });
});

// Every reference solution of the 作問サポート sample sets must be AC against
// its own (computed) expected outputs, in every language.
describe('sample exam / practice sets: reference solutions', () => {
  for (const mode of ['EXAM', 'PRACTICE'] as const) {
    for (const language of LANGUAGES) {
      it(`${mode} / ${language}: every solution is AC`, async () => {
        const { client: teacher } = await signupTeacher();
        const res = await teacher.post('/api/exams/samples', { mode, language });
        expect(res.status).toBe(201);
        const { tasks } = await examWithTasks(res.body.exam.id);
        for (const task of tasks) {
          const verdict = await gradeCodeOnJudge(task, task.testCases, task.solutions[0].code);
          expect({ task: task.title, status: verdict.overallStatus }).toEqual({ task: task.title, status: 'AC' });
          expect(verdict.score).toBe(task.points);
        }
      });
    }
    for (const language of LANGUAGES) {
      it(`${mode} / ${language}, files: every solution is AC, every starter compiles and passes nothing`, async () => {
        const { client: teacher } = await signupTeacher();
        const res = await teacher.post('/api/exams/samples', { mode, language, content: 'FILES' });
        expect(res.status).toBe(201);
        const { tasks } = await examWithTasks(res.body.exam.id);
        for (const task of tasks) {
          const solved = await gradeCodeOnJudge(task, task.testCases, task.solutions[0].code);
          const starter = await gradeCodeOnJudge(task, task.testCases, task.starterCode!);
          expect([task.title, solved.overallStatus, solved.score]).toEqual([task.title, 'AC', task.points]);
          expect([task.title, starter.overallStatus, starter.score]).toEqual([task.title, 'WA', 0]);
          expect(starter.results.map((r) => r.status).filter((s) => s !== 'WA')).toEqual([]);
        }
      });
    }
  }
});
