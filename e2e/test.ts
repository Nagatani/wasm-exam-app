import { test as base, expect, type Page } from '@playwright/test';

export { expect };

/** What went wrong on a page that no assertion would notice. */
export function watchPage(page: Page, problems: string[]) {
  page.on('pageerror', (err) => {
    // Monaco's own way to drop work the next edit or a closed editor made pointless.
    if (err.message === 'Canceled' && /\/vs\//.test(err.stack ?? '')) return;
    problems.push(`uncaught error on ${page.url()}: ${err.message}${err.stack ? `\n${err.stack}` : ''}`);
  });
  page.on('console', (msg) => {
    // A failed request is judged by its status below; specs cut connections on purpose.
    if (msg.type() !== 'error' || msg.text().startsWith('Failed to load resource')) return;
    problems.push(`console error on ${page.url()}: ${msg.text()}`);
  });
  page.on('response', (res) => {
    if (res.status() >= 500 && new URL(res.url()).pathname !== '/api/health') {
      problems.push(`${res.status()} from ${res.request().method()} ${res.url()}`);
    }
  });
}

/**
 * Playwright's `test`, for every spec: a run also fails when a page threw,
 * logged an error (a CSP violation, for one) or got a 5xx. A spec that causes
 * one on purpose names it: `test.use({ expectedProblems: [/…/] })`.
 */
export const test = base.extend<{ expectedProblems: RegExp[]; watched: void }>({
  expectedProblems: [[], { option: true }],
  watched: [
    async ({ browser, expectedProblems }, use) => {
      const problems: string[] = [];
      const watch = (page: Page) => watchPage(page, problems);
      const onContext = (context: import('@playwright/test').BrowserContext) => context.on('page', watch);
      browser.on('context', onContext);
      await use();
      browser.off('context', onContext);
      expect(problems.filter((p) => !expectedProblems.some((e) => e.test(p)))).toEqual([]);
    },
    { auto: true },
  ],
});
