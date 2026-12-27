import './lib/loadEnv.ts';
import { config, describeConfig, validateConfig } from './config.ts';
import { createApp } from './app.ts';
import { sql } from './lib/db.ts';
import { startSessionCleanup } from './lib/session.ts';
import { resumePendingGrading } from './lib/grading.ts';
import { holdSettling } from './lib/attempts.ts';
import { startGradingSweeper } from './lib/gradingSweeper.ts';
import { startRuntimesCheck } from './lib/runtimes.ts';

// A typo in a tuning knob must stop the server, not silently run on the
// default (config.ts).
const problems = validateConfig();
if (problems.length > 0) {
  for (const p of problems) console.error(`config: ${p}`);
  process.exit(1);
}
console.log(`config: ${describeConfig()}`);
if (!config.judgeUrl()) {
  console.warn(
    'config: JUDGE_URL is not set — exams cannot be graded (submits stay 採点中) and Java cannot run.',
  );
}

// Before the first request: a student's page would finalize an attempt whose
// time ran out while the server was down.
holdSettling(config.settleHoldSeconds() * 1000);

const PORT = config.port();
const server = createApp().listen(PORT, () => {
  console.log(`server listening on :${PORT}`);
});

// Longer than a reverse proxy keeps an idle connection (nginx: 60s): closed
// first on this side, a request just sent on it would become a 502.
server.keepAliveTimeout = 75_000;

startSessionCleanup();
startGradingSweeper();
startRuntimesCheck();

// Attempts left in GRADING (e.g. the server restarted mid-grading) are
// re-queued; their drafts are still there to grade from.
resumePendingGrading()
  .then((n) => {
    if (n > 0) console.log(`grading: resumed ${n} pending attempt(s)`);
  })
  .catch((err) => console.error('grading: could not resume pending attempts:', err));

// `docker stop` / Ctrl+C: stop accepting requests, let in-flight ones finish
// (bounded), close the DB pool, exit. Nothing is lost by stopping mid-grading:
// those attempts stay GRADING and are resumed on the next start.
const SHUTDOWN_GRACE_MS = 8_000;
let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal}: shutting down`);
  const force = setTimeout(() => process.exit(0), SHUTDOWN_GRACE_MS);
  force.unref();
  server.close(() => {
    void sql.end({ timeout: 5 }).finally(() => process.exit(0));
  });
  // Idle keep-alive sockets would otherwise hold close() until the grace ends.
  server.closeIdleConnections();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
