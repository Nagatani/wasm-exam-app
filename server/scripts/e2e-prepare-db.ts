// Prepares the browser E2E suite's database (see playwright.config.ts):
// creates + migrates it via the same `_test`-name-guarded helper the server's
// test suites use, then empties every application table so each run starts from a
// blank system (the first signup becomes the teacher, like a fresh deploy).
// Run with `node scripts/e2e-prepare-db.ts` from server/.
import { createSql } from '../src/lib/db.ts';
import { prepareTestDatabase, truncateAppTables } from '../test/integration/prepareTestDatabase.ts';

async function main() {
  const url = process.env.DATABASE_URL;
  await prepareTestDatabase(url); // refuses any database not named *_test
  const db = createSql(url!, { max: 1 });
  try {
    await truncateAppTables(db, url);
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
