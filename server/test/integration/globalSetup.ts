import fs from 'node:fs';
import path from 'node:path';
import { prepareTestDatabase } from './prepareTestDatabase';

// The stub page the SPA fallback serves in the tests (CLIENT_DIST_PATH).
export const STUB_INDEX_HTML = '<!doctype html><html><body><div id="root"></div></body></html>';

// `integration` project: create + migrate the *_test database once before
// the suite, and write the stub frontend build. process.env.TEST_DATABASE_URL
// and TEST_CLIENT_DIST are set by vitest.config.mts.
export default async function setup(): Promise<void> {
  const dist = process.env.TEST_CLIENT_DIST;
  if (dist) {
    fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(dist, 'index.html'), STUB_INDEX_HTML);
  }
  await prepareTestDatabase(process.env.TEST_DATABASE_URL);
}
