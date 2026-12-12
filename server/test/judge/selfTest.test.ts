import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, stopServer } from '../integration/helpers';
import { runSelfTest, SELF_TEST_LANGUAGES } from '../../src/lib/selfTest';

// 採点環境の自己診断 against the real judge: every language's reference
// program must come back AC through judgeSubmission().

beforeAll(startServer);
afterAll(stopServer);

describe('grading self-test', () => {
  it('is AC in every language on the real judge', async () => {
    const report = await runSelfTest('self-test-user');
    expect(report).toMatchObject({ ok: true, db: 'ok', judge: 'ok' });
    expect(report.languages.map((l) => [l.language, l.status])).toEqual(
      SELF_TEST_LANGUAGES.map((l) => [l, 'AC']),
    );
  });
});
