// The Express app itself, without binding a port — index.ts calls
// createApp().listen(), and the integration tests (server/test/integration)
// mount the same app on an ephemeral port against a separate test database.
import express, { type Express } from 'express';
import path from 'node:path';
import { corsMiddleware } from './lib/cors.ts';
import { getHealth } from './lib/health.ts';
import { CSP_REPORT_PATH, cspMiddleware, cspMode, cspReportHandler } from './lib/csp.ts';
import { authRouter } from './routes/auth.ts';
import { adminRouter } from './routes/admin.ts';
import { examsRouter } from './routes/exams.ts';
import { coursesRouter } from './routes/courses.ts';
import { studentsRouter } from './routes/students.ts';
import { tasksRouter } from './routes/tasks.ts';
import { taskBankRouter } from './routes/taskBank.ts';
import { testCasesRouter } from './routes/testCases.ts';
import { studentRouter } from './routes/student.ts';
import { practiceRouter } from './routes/practice.ts';
import { uploadsRouter } from './routes/uploads.ts';
import { UPLOADS_DIR, UPLOADS_URL_PREFIX } from './lib/uploads.ts';
import { RUNTIMES_DIR, RUNTIMES_URL_PREFIX } from './lib/runtimes.ts';
import { errorHandler } from './lib/http.ts';

const JSON_BODY_LIMIT = '10mb';

// A missing static file: a plain 404 (no index.html, no logged error).
function plainNotFound(_req: express.Request, res: express.Response) {
  res.status(404).end();
}

export function createApp(): Express {
  const app = express();
  const CORS_ORIGIN = process.env.CORS_ORIGIN ?? 'http://localhost:5173';
  // server/src and server/dist (`node src/index.ts` in dev vs. compiled prod) sit at the same
  // depth under server/, so this resolves to the repo-root frontend build
  // output either way. Override via CLIENT_DIST_PATH if that ever changes.
  const CLIENT_DIST_PATH = process.env.CLIENT_DIST_PATH
    ? path.resolve(process.env.CLIENT_DIST_PATH)
    : path.resolve(import.meta.dirname, '../../dist');

  // Behind a reverse proxy, TRUST_PROXY tells Express to take the client IP
  // from X-Forwarded-For (e.g. `1` = one proxy hop, or the proxy's address).
  // The login rate limit (lib/loginRateLimit.ts) keys on req.ip, so without
  // this every request would appear to come from the proxy.
  const TRUST_PROXY = process.env.TRUST_PROXY?.trim();
  if (TRUST_PROXY) {
    app.set('trust proxy', /^\d+$/.test(TRUST_PROXY) ? Number(TRUST_PROXY) : TRUST_PROXY === 'true' ? true : TRUST_PROXY);
  }

  app.use(corsMiddleware({ origin: CORS_ORIGIN, credentials: true }));
  // CSP violation reports arrive as application/csp-report (report-uri), so
  // this route parses that type itself, before the generic JSON parser.
  app.post(
    CSP_REPORT_PATH,
    express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '16kb' }),
    cspReportHandler,
  );
  // Large enough for what the API itself accepts (an exam import of up to 200
  // tasks, check-solution's 50 inputs, a run reporting every test's output up
  // to the 64KB limit); express.json()'s 100kb default refused those with 413.
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  // @wasmer/sdk (the in-browser C sandbox, Phase 3) needs SharedArrayBuffer,
  // which browsers only expose on a cross-origin-isolated page. Vite's dev
  // server sets these itself (vite.config.ts); this server needs to set them
  // too now that it can also be the one serving the frontend HTML (see below).
  app.use((_req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    // Baseline hardening that needs no allow-list design (unlike a CSP, which
    // would have to enumerate Monaco / Pyodide / WebLLM / Wasmer sources):
    // never MIME-sniff a response into something executable (matters for
    // teacher-uploaded /uploads/* images), and don't leak full URLs (exam /
    // task ids) to other origins in the Referer header.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(
    cspMiddleware(
      cspMode(process.env.CSP_MODE),
      (process.env.CSP_EXTRA_SOURCES ?? '').split(/\s+/),
    ),
  );

  // Process liveness only (the process answers HTTP).
  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  // Readiness for exams: DB + judge (lib/health.ts). 503 when either is down,
  // so a Docker healthcheck / uptime monitor can alert on it.
  app.get('/api/health', (_req, res, next) => {
    getHealth()
      .then((health) => res.status(health.ok ? 200 : 503).json(health))
      .catch(next);
  });

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/exams', examsRouter);
  app.use('/api/courses', coursesRouter);
  app.use('/api/students', studentsRouter);
  app.use('/api/tasks', tasksRouter);
  app.use('/api/task-bank', taskBankRouter);
  app.use('/api/test-cases', testCasesRouter);
  app.use('/api/student/practice', practiceRouter);
  app.use('/api/student', studentRouter);
  app.use('/api/uploads', uploadsRouter);
  // An unknown API path is a JSON 404, not the SPA's index.html.
  app.use('/api', (_req: express.Request, res: express.Response) => {
    res.status(404).json({ error: '見つかりません。' });
  });

  // Task-statement images (POST /api/uploads above writes here) — served
  // publicly, no auth: see lib/uploads.ts for why. Registered before the
  // frontend's own static/catch-all block below just for clarity of intent;
  // order doesn't matter between the two since their path prefixes don't
  // overlap (/uploads/* vs. everything else).
  app.use(UPLOADS_URL_PREFIX, express.static(UPLOADS_DIR), plainNotFound);

  // Self-hosted browser runtimes (lib/runtimes.ts). Every path under it
  // carries a version or content hash, so they're cached immutably. A missing
  // file must be a plain 404, not the SPA's index.html (a runtime loader
  // handed HTML fails with a far more confusing error) — and not an error
  // passed to next(), which would log a stack trace per request.
  app.use(
    RUNTIMES_URL_PREFIX,
    express.static(RUNTIMES_DIR, { maxAge: '1y', immutable: true }),
    plainNotFound,
  );

  // Serves the frontend's production build (`npm run build` at the repo root)
  // so one `npm start` here runs the whole app — no separate Vite dev-server
  // terminal needed for day-to-day operation. Registered after the API routes
  // so /api/* always reaches Express handlers first; anything else falls back
  // to index.html so React Router's client-side routes survive a hard refresh.
  //
  // Vite outputs content-hashed bundles under /assets/*, which are safe to
  // cache immutably for a year; index.html must revalidate on every load so
  // browsers pick up new asset hashes immediately after a deploy.
  app.use(
    '/assets',
    express.static(path.join(CLIENT_DIST_PATH, 'assets'), {
      maxAge: '1y',
      immutable: true,
    }),
    // A chunk from an older build (removed by a redeploy) must fail as a 404 —
    // index.html in its place breaks the page with a parse error; the
    // frontend reloads on the failed import (src/main.tsx).
    plainNotFound,
  );
  app.use(
    express.static(CLIENT_DIST_PATH, {
      setHeaders(res, filePath) {
        if (path.basename(filePath) === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
  app.get('*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(CLIENT_DIST_PATH, 'index.html'), { cacheControl: false });
  });

  // Last: answers errors forwarded by the routers (lib/http.ts) — HttpError
  // with its status, anything unexpected with a logged 500.
  app.use(errorHandler);

  return app;
}
