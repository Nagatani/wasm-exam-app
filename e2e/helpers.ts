import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const PASSWORD = 'password123';
export const TEACHER = 'teacher01';

// An editor on the page first: `window.monaco` appears before Monaco has
// loaded completely, and calling it that early leaves parts of it out (the
// suggestions, for one).
export async function waitForEditor(page: Page) {
  await page.locator('.monaco-editor').first().waitFor();
  await page.waitForFunction(() => (window as any).monaco.editor.getModels().length > 0);
}

// The code in the editor, null until there is one — for polling after a
// reload, when a Monaco that is still loading must not be called yet either.
export function editorCode(page: Page): Promise<string | null> {
  return page.evaluate(() =>
    document.querySelector('.monaco-editor')
      ? ((window as any).monaco?.editor.getModels()[0]?.getValue() ?? null)
      : null,
  );
}

// Put code into Monaco (typing into it is unreliable — auto-indent /
// auto-close, see CLAUDE.md). Re-applies until it sticks: the page may still
// be loading the task and overwrite the editor with the starter code.
export async function setEditorCode(page: Page, code: string) {
  await waitForEditor(page);
  await expect
    .poll(async () => {
      await page.evaluate((c) => {
        const model = (window as any).monaco.editor.getModels()[0];
        if (model.getValue() !== c) model.setValue(c);
      }, code);
      await page.waitForTimeout(300);
      return page.evaluate(() => (window as any).monaco.editor.getModels()[0].getValue());
    })
    .toBe(code);
}

// Log in as `studentNumber`, signing it up first if it doesn't exist yet.
export async function apiLogin(request: APIRequestContext, studentNumber: string) {
  const login = await request.post('/api/auth/login', { data: { studentNumber, password: PASSWORD } });
  if (login.ok()) return;
  const signup = await request.post('/api/auth/signup', { data: { studentNumber, password: PASSWORD } });
  expect(signup.ok(), `signup ${studentNumber} → ${signup.status()} ${await signup.text()}`).toBeTruthy();
}

// Log in as the shared teacher account. Whichever spec file runs first on the
// fresh E2E database creates it (the first signup becomes the teacher), so the
// files don't depend on running in a particular order.
export async function apiLoginTeacher(request: APIRequestContext) {
  await apiLogin(request, TEACHER);
  const me = await (await request.get('/api/auth/me')).json();
  expect(me.user.role, `${TEACHER} must be the first account on the E2E database`).toBe('TEACHER');
}
