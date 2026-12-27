import { readFileSync } from 'node:fs';
import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from './test';
import { apiLogin, apiLoginTeacher } from './helpers';

// Every page of the app, opened as its role in a wide and a phone-sized
// window: it loads, has one heading and a title, nothing sticks out sideways,
// and every control has a name. The list is checked against App.tsx, so a new
// page can't be left out. (Runs last by its name: it only reads.)

const STUDENT = 'pages01';

interface Seed {
  exam: string; task: string; answering: { exam: string; task: string }; practice: string; practiceTask: string; course: string; student: string; assisted: string;
}

async function seed(teacher: APIRequestContext, student: APIRequestContext): Promise<Seed> {
  const post = async (url: string, data: unknown = {}) => {
    const res = await teacher.post(url, { data });
    expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  const long = 'とても長い名前の問題'.repeat(6);
  const { course } = await post('/api/courses', { name: '画面の確認用クラス', term: '2026後期' });
  const { user } = await (await student.get('/api/auth/me')).json();
  await post(`/api/courses/${course.id}/enrollments`, { studentNumbers: [STUDENT] });
  const make = async (mode: 'EXAM' | 'PRACTICE', name: string = mode) => {
    const { exam } = await post('/api/exams', {
      title: `画面の確認（${name}）`, mode, courseId: course.id, description: '説明',
      ...(mode === 'EXAM' ? { timeLimitMinutes: 60, maxAttempts: 2 } : {}),
    });
    const { task } = await post(`/api/exams/${exam.id}/tasks`, {
      title: long, points: 10, language: 'JS',
      statementMarkdown: `本文 ${'x'.repeat(200)}\n\n| a | b |\n|---|---|\n| ${'長い'.repeat(40)} | 2 |\n\n\`\`\`\n${'code '.repeat(60)}\n\`\`\`\n\n$x^2$`,
    });
    await post(`/api/tasks/${task.id}/test-cases`, { input: '1 '.repeat(200), expectedOutput: '1'.repeat(300), isSample: true });
    await teacher.patch(`/api/exams/${exam.id}`, { data: { status: 'PUBLISHED', resultsReleased: mode === 'EXAM' } });
    return { exam: exam.id as string, task: task.id as string };
  };
  const exam = await make('EXAM');
  const answering = await make('EXAM', '受験中');
  const practice = await make('PRACTICE');
  // The student is a TA of another course.
  const other = (await post('/api/courses', { name: '担当クラス' })).course;
  await post(`/api/courses/${other.id}/assistants`, { studentNumber: STUDENT });
  const assisted = (await post('/api/exams', { title: '担当クラスの演習', mode: 'PRACTICE', courseId: other.id })).exam.id as string;
  await teacher.patch(`/api/exams/${assisted}`, { data: { status: 'PUBLISHED' } });
  await post('/api/announcements', { title: 'お知らせ', body: '本文 https://example.com/' });

  await student.post(`/api/student/exams/${exam.exam}/attempts`);
  const metrics = { keystrokeCount: 1, pasteCount: 0, pastedCharCount: 0, timeSpentSeconds: 5 };
  await student.put(`/api/student/tasks/${exam.task}/draft`, { data: { code: `print(1); // ${'長'.repeat(150)}`, ...metrics } });
  await student.post(`/api/student/exams/${exam.exam}/submit`);
  await expect
    .poll(async () => (await (await student.get(`/api/student/exams/${exam.exam}/result`)).json()).attempt?.score ?? null, { timeout: 30_000 })
    .not.toBeNull();
  // A second one, for the page of an attempt under way.
  await student.post(`/api/student/exams/${answering.exam}/attempts`);
  return {
    ...exam, answering, practice: practice.exam, practiceTask: practice.task, course: course.id, student: user.id, assisted,
  };
}

// path in App.tsx → addresses to open. [] = not a page of its own (the reason beside it).
const PAGES = (s: Seed): Record<'anyone' | 'student' | 'teacher', Record<string, string[]>> => ({
  anyone: {
    '/login': ['/login'],
    '/signup': ['/signup'],
    '/forgot-password': ['/forgot-password'],
    '*': ['/no-such-page'],
  },
  student: {
    '/': [], // sends to the role's dashboard
    '/change-password': [], // the forced first change; student-password.spec.ts
    '/student': ['/student'],
    '/student/exams': ['/student/exams'],
    '/student/practice': ['/student/practice'],
    '/student/records': ['/student/records'],
    '/student/announcements': ['/student/announcements'],
    '/student/assist': ['/student/assist'],
    '/student/assist/exams/:examId': [`/student/assist/exams/${s.assisted}`],
    '/student/exams/:examId/tasks/:taskId': [`/student/exams/${s.answering.exam}/tasks/${s.answering.task}`],
    '/student/exams/:examId/finished': [`/student/exams/${s.exam}/finished`],
    '/student/exams/:examId/result/tasks/:taskId': [`/student/exams/${s.exam}/result/tasks/${s.task}`],
    '/student/practice/exams/:examId': [`/student/practice/exams/${s.practice}`],
    '/student/practice/exams/:examId/tasks/:taskId': [`/student/practice/exams/${s.practice}/tasks/${s.practiceTask}`],
    '/playground': ['/playground'],
  },
  teacher: {
    '/settings': ['/settings'],
    '/settings/:section': ['/settings/ai', '/settings/account', '/settings/password'],
    '/teacher': ['/teacher'],
    '/teacher/exams': ['/teacher/exams'],
    '/teacher/exams/export': ['/teacher/exams/export'],
    '/teacher/exams/import': ['/teacher/exams/import'],
    '/teacher/class-status': ['/teacher/class-status'],
    '/teacher/exams/:examId': [`/teacher/exams/${s.exam}`, `/teacher/exams/${s.practice}`],
    '/teacher/exams/:examId/settings': [`/teacher/exams/${s.exam}/settings`],
    '/teacher/exams/:examId/tasks/:taskId': [`/teacher/exams/${s.exam}/tasks/${s.task}`],
    '/teacher/tasks/:taskId/preview': [`/teacher/tasks/${s.task}/preview`],
    '/teacher/exams/:examId/results': [`/teacher/exams/${s.exam}/results`],
    '/teacher/exams/:examId/results/review': [`/teacher/exams/${s.exam}/results/review`],
    '/teacher/exams/:examId/print': [`/teacher/exams/${s.exam}/print`],
    '/teacher/exams/:examId/practice-stats': [`/teacher/exams/${s.practice}/practice-stats`],
    '/teacher/announcements': ['/teacher/announcements'],
    '/teacher/courses': ['/teacher/courses'],
    '/teacher/courses/:courseId': [`/teacher/courses/${s.course}`],
    '/teacher/courses/:courseId/grades': [`/teacher/courses/${s.course}/grades`],
    '/teacher/courses/:courseId/students/:studentId': [`/teacher/courses/${s.course}/students/${s.student}`],
    '/teacher/help': ['/teacher/help'],
    '/teacher/help/:doc': ['/teacher/help/teacher-guide', '/teacher/help/languages', '/teacher/help/data-import', '/teacher/help/exam-json'],
    '/teacher/admin': ['/teacher/admin'],
    '/teacher/admin/:section': ['/teacher/admin/runtimes', '/teacher/admin/accounts', '/teacher/admin/roles', '/teacher/admin/history', '/teacher/admin/dev'],
    '/teacher/ai-eval': ['/teacher/ai-eval'],
    '/teacher/sandbox': ['/teacher/sandbox'],
  },
});

/** Runs in the page: what a visitor (or a screen reader) would stumble over. */
function inspect(): string[] {
  const found: string[] = [];
  const visible = (el: Element) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && !el.closest('[inert], [hidden], [aria-hidden="true"]') && getComputedStyle(el).visibility === 'visible';
  };
  const show = (el: Element) => el.outerHTML.replace(/\s+/g, ' ').slice(0, 140);
  const text = (ids: string | null) => (ids ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join('').trim();
  const headings = [...document.querySelectorAll('h1')].filter(visible);
  if (headings.length !== 1) found.push(`${headings.length} h1`);
  if (!document.title.trim()) found.push('no title');
  const width = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > width + 1) {
    const wide = [...document.body.querySelectorAll('*')].filter((el) => {
      if (!visible(el) || el.getBoundingClientRect().right <= width + 1) return false;
      for (let p = el.parentElement; p; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return false;
      return true;
    });
    found.push(`${document.documentElement.scrollWidth}px wide in ${width}px: ${wide.slice(-1).map(show).join('')}`);
  }
  // Monaco's own markup is not ours to check.
  const ours = (selector: string) => [...document.querySelectorAll(selector)].filter((el) => visible(el) && !el.closest('.monaco-editor'));
  for (const el of ours('button, a[href], [role=button], [role=tab], [role=separator][tabindex]')) {
    const label = el.getAttribute('aria-label') || text(el.getAttribute('aria-labelledby')) || el.textContent?.trim() || el.querySelector('img[alt], svg title')?.outerHTML;
    if (!label && !el.getAttribute('title')) found.push(`no name: ${show(el)}`);
  }
  for (const el of ours('input:not([type=hidden]), select, textarea') as HTMLInputElement[]) {
    if (!el.labels?.length && !el.getAttribute('aria-label') && !text(el.getAttribute('aria-labelledby'))) found.push(`no label: ${show(el)}`);
  }
  for (const el of ours('img:not([alt])')) found.push(`no alt: ${show(el)}`);
  for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls']) {
    for (const el of ours(`[${attr}]`)) {
      const missing = el.getAttribute(attr)!.split(/\s+/).filter((id) => id && !document.getElementById(id));
      // A closed popup's element may not exist yet.
      if (missing.length > 0 && el.getAttribute('aria-expanded') !== 'false') found.push(`${attr} → #${missing.join(' #')}: ${show(el)}`);
    }
  }
  const ids = [...document.querySelectorAll('[id]')].filter((el) => !el.closest('.monaco-editor, svg')).map((el) => el.id);
  const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (twice.length > 0) found.push(`id used twice: ${twice.join(', ')}`);
  // Statements and the guides may write about `undefined` themselves.
  const shownText = [...document.querySelectorAll<HTMLElement>('h1, h2, h3, p, li, td, dd, span, button, a')]
    .filter((el) => !el.closest('.markdown-body, .monaco-editor') && el.childElementCount === 0)
    .map((el) => el.textContent)
    .join('\n');
  if (/\b(undefined|NaN|\[object Object\]|Invalid Date)\b/.test(shownText)) found.push('undefined / NaN / Invalid Date in the text');
  return found;
}

const SIZES = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];

async function visit(page: Page, url: string): Promise<string[]> {
  const found: string[] = [];
  await page.setViewportSize(SIZES[0]);
  await page.goto(url);
  await page.locator('h1').first().waitFor({ timeout: 15_000 }).catch(() => found.push(`${url}: no h1 appeared`));
  // The data behind it, then what it draws from that.
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    found.push(...(await page.evaluate(inspect)).map((p) => `${url} @${size.width}: ${p}`));
  }
  return found;
}

test('every page opens cleanly in a wide and a narrow window', async ({ browser, playwright, baseURL }) => {
  test.setTimeout(300_000);
  const teacher = await playwright.request.newContext({ baseURL });
  await apiLoginTeacher(teacher);
  const student = await playwright.request.newContext({ baseURL });
  await apiLogin(student, STUDENT);
  const s = await seed(teacher, student);
  const pages = PAGES(s);

  const routes = [...readFileSync('src/App.tsx', 'utf8').matchAll(/\bpath="([^"]+)"/g)].map((m) => m[1]);
  const listed = Object.values(pages).flatMap((group) => Object.keys(group));
  expect(listed.sort()).toEqual(routes.sort());

  const visitAll = async (urls: string[], storageState?: Awaited<ReturnType<APIRequestContext['storageState']>>) => {
    const context = await browser.newContext({ baseURL, storageState });
    const page = await context.newPage();
    const found: string[] = [];
    for (const url of urls) found.push(...(await visit(page, url)));
    await context.close();
    return found;
  };
  const found = (
    await Promise.all([
      visitAll(Object.values(pages.anyone).flat()),
      visitAll(Object.values(pages.student).flat(), await student.storageState()),
      visitAll(Object.values(pages.teacher).flat(), await teacher.storageState()),
    ])
  ).flat();
  for (const id of [s.exam, s.answering.exam, s.practice]) await teacher.delete(`/api/exams/${id}`);
  await teacher.delete(`/api/courses/${s.course}`);
  expect(found).toEqual([]);
});
