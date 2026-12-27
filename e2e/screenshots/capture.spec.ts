import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page, type PlaywrightWorkerArgs } from '@playwright/test';

// Generates documentation screenshots into `docs/images/` whenever the UI
// changes. Run via: `npm run docs:screenshots`.
//
// Each screenshot is captured from a freshly seeded database with realistic
// Japanese lecture data so every screen (dashboard, courses, exam detail, task
// editor, preview, results, practice stats, admin, student dashboard) looks
// complete and consistent.

test.describe.configure({ mode: 'serial' });

const OUT_DIR = path.resolve('docs/images');
const TEACHER_ID = 'teacher01';
const TEACHER_PW = 'teacherpass123';
const STUDENT_PW = 'studentpass123';

interface SeededIds {
  courseId: string;
  examId: string;
  task1Id: string;
  task2Id: string;
  practiceId: string;
  pTask1Id: string;
  pTask2Id: string;
}

let ids: SeededIds;

async function apiPost(request: APIRequestContext, url: string, data?: unknown) {
  const res = await request.post(url, data === undefined ? undefined : { data });
  expect(res.ok(), `POST ${url} -> ${res.status()} ${await res.text()}`).toBeTruthy();
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function apiPut(request: APIRequestContext, url: string, data: unknown) {
  const res = await request.put(url, { data });
  expect(res.ok(), `PUT ${url} -> ${res.status()} ${await res.text()}`).toBeTruthy();
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function apiPatch(request: APIRequestContext, url: string, data: unknown) {
  const res = await request.patch(url, { data });
  expect(res.ok(), `PATCH ${url} -> ${res.status()} ${await res.text()}`).toBeTruthy();
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function seedDemoData(baseURL: string, playwright: PlaywrightWorkerArgs['playwright']): Promise<SeededIds> {
  const teacherApi = await playwright.request.newContext({ baseURL });

  // 1. First signup becomes TEACHER automatically.
  await apiPost(teacherApi, '/api/auth/signup', {
    studentNumber: TEACHER_ID,
    password: TEACHER_PW,
  });

  // 2. Create a course and bulk-create 3 students (1 keeps initial password so
  //    the key badge is visible in the course roster screenshot).
  const { course } = await apiPost(teacherApi, '/api/courses', {
    name: '情報処理基礎A',
    term: '2026年度前期',
  });
  const bulk = await apiPost(teacherApi, '/api/students/bulk', {
    courseId: course.id,
    students: [
      { studentNumber: '2026001', displayName: '山田 太郎' },
      { studentNumber: '2026002', displayName: '鈴木 花子' },
      { studentNumber: '2026003', displayName: '佐藤 健太' },
    ],
  });
  const initialPasswords = new Map<string, string>(
    (bulk.created as { studentNumber: string; initialPassword: string }[]).map((r) => [
      r.studentNumber,
      r.initialPassword,
    ]),
  );

  // 3. Published EXAM (with 2 JS tasks, test cases, and reference solutions).
  const { exam } = await apiPost(teacherApi, '/api/exams', {
    title: '第3回 確認テスト（条件分岐と繰り返し）',
    description: '標準入出力と条件分岐の基本を確認する小テストです。全2問・制限時間30分。',
    mode: 'EXAM',
    timeLimitMinutes: 30,
    maxAttempts: 1,
    defaultLanguage: 'JS',
    courseId: course.id,
  });

  const { task: task1 } = await apiPost(teacherApi, `/api/exams/${exam.id}/tasks`, {
    order: 0,
    title: '2つの整数の和',
    language: 'JS',
    points: 10,
    tags: ['標準入出力', '演算'],
    isPublic: true,
    statementMarkdown: [
      '空白区切りで与えられる2つの整数 `a`, `b` を読み込み、その和 `a + b` を1行で出力してください。',
      '',
      '### 入力形式',
      '- 1行目に整数 `a` と `b` が空白区切りで与えられます（`-1000 <= a, b <= 1000`）。',
      '',
      '### 出力形式',
      '- `a + b` の結果を整数で1行出力してください。',
    ].join('\n'),
    starterCode: "const [a, b] = readline().split(' ').map(Number);\n// ここに解答を書く\n",
  });
  await apiPost(teacherApi, `/api/tasks/${task1.id}/test-cases`, {
    order: 0,
    input: '1 2',
    expectedOutput: '3',
    isSample: true,
  });
  await apiPost(teacherApi, `/api/tasks/${task1.id}/test-cases`, {
    order: 1,
    input: '-5 12',
    expectedOutput: '7',
    isSample: false,
  });
  const t1Solution = "const [a, b] = readline().split(' ').map(Number);\nprint(a + b);\n";
  await apiPut(teacherApi, `/api/tasks/${task1.id}/solutions/JS`, { code: t1Solution });

  const { task: task2 } = await apiPost(teacherApi, `/api/exams/${exam.id}/tasks`, {
    order: 1,
    title: '偶奇の判定',
    language: 'JS',
    points: 10,
    tags: ['条件分岐'],
    isPublic: true,
    statementMarkdown: [
      '整数 `n` が与えられます。偶数なら `EVEN`、奇数なら `ODD` と出力してください。',
      '',
      '### 入力形式',
      '- 1行目に整数 `n` が与えられます。',
    ].join('\n'),
    starterCode: 'const n = Number(readline());\n// ここに解答を書く\n',
  });
  await apiPost(teacherApi, `/api/tasks/${task2.id}/test-cases`, {
    order: 0,
    input: '4',
    expectedOutput: 'EVEN',
    isSample: true,
  });
  await apiPost(teacherApi, `/api/tasks/${task2.id}/test-cases`, {
    order: 1,
    input: '7',
    expectedOutput: 'ODD',
    isSample: false,
  });
  const t2Solution = "const n = Number(readline());\nprint(n % 2 === 0 ? 'EVEN' : 'ODD');\n";
  await apiPut(teacherApi, `/api/tasks/${task2.id}/solutions/JS`, { code: t2Solution });

  await apiPatch(teacherApi, `/api/exams/${exam.id}`, { status: 'PUBLISHED' });

  // 4. Published PRACTICE set (with AI hints enabled).
  const { exam: practice } = await apiPost(teacherApi, '/api/exams', {
    title: '第3回 演習問題（標準入出力の練習）',
    description: '講義中に何度でも提出して動作確認できる演習セットです。',
    mode: 'PRACTICE',
    defaultLanguage: 'JS',
    courseId: course.id,
  });

  const { task: pTask1 } = await apiPost(teacherApi, `/api/exams/${practice.id}/tasks`, {
    order: 0,
    title: '3つの整数の最大値',
    language: 'JS',
    points: 10,
    aiHintEnabled: true,
    aiHintMaxStage: 2,
    statementMarkdown: '空白区切りの3つの整数を読み込み、最大値を1行で出力してください。',
    starterCode: "const nums = readline().split(' ').map(Number);\n",
  });
  const { testCase: pt1c1 } = await apiPost(teacherApi, `/api/tasks/${pTask1.id}/test-cases`, {
    order: 0,
    input: '3 9 5',
    expectedOutput: '9',
    isSample: true,
  });

  const { task: pTask2 } = await apiPost(teacherApi, `/api/exams/${practice.id}/tasks`, {
    order: 1,
    title: '文字列の反転',
    language: 'JS',
    points: 10,
    aiHintEnabled: true,
    aiHintMaxStage: 2,
    statementMarkdown: '1行の文字列を読み込み、逆順にして出力してください。',
    starterCode: 'const s = readline();\n',
  });
  const { testCase: pt2c1 } = await apiPost(teacherApi, `/api/tasks/${pTask2.id}/test-cases`, {
    order: 0,
    input: 'hello',
    expectedOutput: 'olleh',
    isSample: true,
  });
  await apiPatch(teacherApi, `/api/exams/${practice.id}`, { status: 'PUBLISHED' });

  // 5. Draft exam so teacher dashboard displays both PUBLISHED and DRAFT badges.
  await apiPost(teacherApi, '/api/exams', {
    title: '第4回 確認テスト（配列・作成中）',
    description: '次週の講義向けの下書き試験です。',
    mode: 'EXAM',
    timeLimitMinutes: 30,
    maxAttempts: 1,
    defaultLanguage: 'PYTHON',
    courseId: course.id,
  });

  // 6. Seed realistic student submissions (2026001: full AC, 2026002: partial AC/WA).
  //    2026003 stays untouched so "未提出" and the initial password key badge appear.
  const submitForStudent = async (
    studentNumber: string,
    examTask2Correct: boolean,
    practiceTask2Correct: boolean,
  ) => {
    const api = await playwright.request.newContext({ baseURL });
    const initPw = initialPasswords.get(studentNumber)!;
    await apiPost(api, '/api/auth/login', { studentNumber, password: initPw });
    await apiPost(api, '/api/auth/change-password', {
      currentPassword: initPw,
      newPassword: STUDENT_PW,
    });

    // Take EXAM
    await apiPost(api, `/api/student/exams/${exam.id}/attempts`);
    await apiPut(api, `/api/student/tasks/${task1.id}/draft`, {
      code: t1Solution,
      timeSpentSeconds: 95,
      keystrokeCount: 64,
      pasteCount: 0,
      pastedCharCount: 0,
    });
    await apiPut(api, `/api/student/tasks/${task2.id}/draft`, {
      code: examTask2Correct ? t2Solution : "const n = Number(readline());\nprint('EVEN');\n",
      timeSpentSeconds: 110,
      keystrokeCount: 52,
      pasteCount: 0,
      pastedCharCount: 0,
    });
    // The judge grades the saved drafts; wait until the result is in.
    await apiPost(api, `/api/student/exams/${exam.id}/submit`, {});
    await expect
      .poll(
        async () => (await (await api.get(`/api/student/exams/${exam.id}/result`)).json()).grading,
        { timeout: 60_000 },
      )
      .toBe(false);

    // Submit PRACTICE
    await apiPost(api, `/api/student/practice/tasks/${pTask1.id}/submit`, {
      code: "const nums = readline().split(' ').map(Number);\nprint(Math.max(...nums));\n",
      compileFailed: false,
      outcomes: [{ testCaseId: pt1c1.id, stage: 'success', stdout: '9\n', timeMs: 9 }],
    });
    await apiPost(api, `/api/student/practice/tasks/${pTask2.id}/submit`, {
      code: 'const s = readline();\nprint(s);\n',
      compileFailed: false,
      outcomes: [{ testCaseId: pt2c1.id, stage: 'success', stdout: 'hello\n', timeMs: 8 }],
    });
    if (practiceTask2Correct) {
      await apiPost(api, `/api/student/practice/tasks/${pTask2.id}/submit`, {
        code: "const s = readline();\nprint(s.split('').reverse().join(''));\n",
        compileFailed: false,
        outcomes: [{ testCaseId: pt2c1.id, stage: 'success', stdout: 'olleh\n', timeMs: 8 }],
      });
    }

    await api.dispose();
  };

  await submitForStudent('2026001', true, true);
  await submitForStudent('2026002', false, false);

  // Also submit one pending password-reset request from 2026003 so the admin
  // panel shows a realistic example of the approval queue.
  const anonApi = await playwright.request.newContext({ baseURL });
  await apiPost(anonApi, '/api/auth/request-password-reset', { studentNumber: '2026003' });
  await anonApi.dispose();

  await teacherApi.dispose();

  return {
    courseId: course.id,
    examId: exam.id,
    task1Id: task1.id,
    task2Id: task2.id,
    practiceId: practice.id,
    pTask1Id: pTask1.id,
    pTask2Id: pTask2.id,
  };
}

async function loginAs(page: Page, studentNumber: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('学籍番号').fill(studentNumber);
  await page.getByLabel('パスワード', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'ログイン' }).click();
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
}

async function snap(page: Page, filename: string, options?: { fullPage?: boolean }) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (options?.fullPage) {
    // A full-page capture keeps the viewport's height, so anything sticky
    // (the save row, the task editor's side column) would land mid-page.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll<HTMLElement>('.form-actions, .editor-layout__aside')) {
        el.style.position = 'static';
      }
    });
  }
  await page.screenshot({
    path: path.join(OUT_DIR, filename),
    fullPage: options?.fullPage ?? false,
    animations: 'disabled',
  });
}

test.beforeAll(async ({ playwright, baseURL }) => {
  ids = await seedDemoData(baseURL!, playwright);
});

test('capture teacher documentation screenshots', async ({ page }) => {
  await loginAs(page, TEACHER_ID, TEACHER_PW);
  await expect(page.getByRole('heading', { name: '教員ダッシュボード' })).toBeVisible();
  await expect(page.getByRole('link', { name: /第3回 確認テスト（条件分岐と繰り返し） 試験/ })).toBeVisible();
  await settle(page);
  await snap(page, 'teacher-dashboard.png');

  // The avatar opens the menu (pages + account) from the right
  await page.getByRole('button', { name: 'メニューを開く', exact: true }).click();
  await expect(page.getByRole('link', { name: 'クラス管理' })).toBeVisible();
  await page.waitForTimeout(300);
  await snap(page, 'teacher-menu.png');
  await page.keyboard.press('Escape');

  // インポート, with the demo's exam and practice set read from a file
  const file = await page.request.post('/api/exams/export', { data: { examIds: [ids.examId, ids.practiceId] } });
  await page.goto('/teacher/exams/import');
  await page.getByLabel('試験・演習のJSONファイル').setInputFiles({ name: 'exams.json', mimeType: 'application/json', buffer: await file.body() });
  await expect(page.getByRole('heading', { name: /^取り込む試験・演習/ })).toBeVisible();
  await settle(page);
  await snap(page, 'teacher-import.png');

  // Courses & roster (expand the demo course)
  await page.goto('/teacher/courses');
  await expect(page.getByRole('heading', { name: 'クラス管理' })).toBeVisible();
  await page.getByRole('navigation', { name: 'クラス一覧' }).getByRole('link', { name: /情報処理基礎A/ }).click();
  await expect(page.getByText('山田 太郎')).toBeVisible();
  await expect(page.getByText('佐藤 健太')).toBeVisible();
  await settle(page);
  await snap(page, 'teacher-courses.png', { fullPage: true });

  // Exam detail (settings + publish check + tasks list)
  await page.goto(`/teacher/exams/${ids.examId}`);
  await expect(page.getByText('2つの整数の和')).toBeVisible();
  await expect(page.getByText('偶奇の判定')).toBeVisible();
  await settle(page);
  await snap(page, 'teacher-exam-detail.png', { fullPage: true });

  // Exam settings tab
  await page.goto(`/teacher/exams/${ids.examId}/settings`);
  await expect(page.getByLabel('タイトル', { exact: true })).toBeVisible();
  await settle(page);
  await snap(page, 'teacher-exam-settings.png', { fullPage: true });

  // Task editor (split markdown preview + starter code + test cases + solution)
  await page.goto(`/teacher/exams/${ids.examId}/tasks/${ids.task1Id}`);
  await expect(page.getByRole('heading', { name: '2つの整数の和' })).toBeVisible();
  // Wait for Monaco editor to mount if present
  await page.locator('.monaco-editor').first().waitFor().catch(() => {});
  await page.waitForFunction(() => (window as any).monaco?.editor.getModels().length > 0).catch(() => {});
  const splitBtn = page.getByRole('button', { name: '分割' });
  if (await splitBtn.isVisible().catch(() => false)) {
    await splitBtn.click();
  }
  await settle(page);
  await snap(page, 'teacher-task-editor.png', { fullPage: true });

  // Task preview (student layout preview)
  await page.goto(`/teacher/tasks/${ids.task1Id}/preview`);
  await expect(page.getByRole('heading', { name: /2つの整数の和/ })).toBeVisible();
  await page.locator('.monaco-editor').first().waitFor().catch(() => {});
  await page.waitForFunction(() => (window as any).monaco?.editor.getModels().length > 0).catch(() => {});
  await settle(page);
  await snap(page, 'teacher-task-preview.png');

  // Exam results (EXAM mode)
  await page.goto(`/teacher/exams/${ids.examId}/results`);
  await expect(page.getByText('山田 太郎').first()).toBeVisible();
  await expect(page.getByText('鈴木 花子').first()).toBeVisible();
  await settle(page);
  await snap(page, 'teacher-exam-results.png');

  // Practice stats (PRACTICE mode)
  await page.goto(`/teacher/exams/${ids.practiceId}/practice-stats`);
  await expect(page.getByText('3つの整数の最大値').first()).toBeVisible();
  await expect(page.getByText('山田 太郎').first()).toBeVisible();
  await settle(page);
  await snap(page, 'teacher-practice-stats.png');

  // Admin menu: 概要 (service health), the page /teacher/admin opens on
  await page.goto('/teacher/admin');
  await expect(page.getByRole('heading', { name: '管理者メニュー' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'サービス状態' })).toBeVisible();
  await settle(page);
  await snap(page, 'teacher-admin.png', { fullPage: true });
});

test('capture student dashboard screenshot', async ({ page, playwright, baseURL }) => {
  // An open Python exam the student hasn't taken yet: the dashboard lists it
  // and shows the runtime readiness card (Python is one of the downloaded
  // runtimes). Added only now so the teacher screenshots stay as they were.
  const teacherApi = await playwright.request.newContext({ baseURL });
  await apiPost(teacherApi, '/api/auth/login', { studentNumber: TEACHER_ID, password: TEACHER_PW });
  const { exam } = await apiPost(teacherApi, '/api/exams', {
    title: '第4回 確認テスト（リストと文字列）',
    description: 'リストと文字列の操作を確認する小テストです。全1問・制限時間20分。',
    mode: 'EXAM',
    timeLimitMinutes: 20,
    maxAttempts: 1,
    defaultLanguage: 'PYTHON',
    courseId: ids.courseId,
  });
  const { task } = await apiPost(teacherApi, `/api/exams/${exam.id}/tasks`, {
    order: 0,
    title: '最大値と最小値',
    language: 'PYTHON',
    points: 10,
    statementMarkdown: '空白区切りの整数の列を読み込み、最大値と最小値を空白区切りで1行に出力してください。',
  });
  await apiPost(teacherApi, `/api/tasks/${task.id}/test-cases`, {
    order: 0,
    input: '3 1 4 1 5\n',
    expectedOutput: '5 1',
    isSample: true,
  });
  await apiPatch(teacherApi, `/api/exams/${exam.id}`, {
    status: 'PUBLISHED',
    closesAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
  });
  await teacherApi.dispose();

  // Hold Pyodide's download so the card stays in its "準備中" state (on a
  // fast connection it would be gone before the capture).
  await page.route(/pyodide/, () => {});

  await loginAs(page, '2026001', STUDENT_PW);
  await expect(page.getByRole('heading', { name: '生徒ダッシュボード' })).toBeVisible();
  await expect(page.getByRole('region', { name: '演習' }).getByText('第3回 演習問題（標準入出力の練習）')).toBeVisible();
  await expect(page.getByRole('region', { name: '受験する試験' }).getByText('第4回 確認テスト（リストと文字列）')).toBeVisible();
  await expect(page.getByText('実行環境の準備状況')).toBeVisible();
  await expect(page.getByText('Python（~10MB）: 準備中...')).toBeVisible();
  // Not settle(): the held request keeps the network busy.
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await snap(page, 'student-dashboard.png');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
