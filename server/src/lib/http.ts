import { Router, type ErrorHandler } from './web.ts';
import type { Schema } from './schema.ts';
import { HttpError } from './httpError.ts';

export { HttpError };

// Errors from route handlers and middleware — a throw or a rejected promise —
// reach errorHandler (the server's error handler, see app.ts): lib/web.ts's
// Router forwards them, so one failing request never takes the process down.

// Someone else (or another tab) saved these fields after this editor was
// opened: the later save must not silently undo theirs.
export function assertNoConflict(columns: string[], labels: Record<string, string> = {}): void {
  if (columns.length === 0) return;
  const names = [...new Set(columns.map((c) => labels[c]).filter(Boolean))];
  throw new HttpError(
    409,
    `開いたあとに、ほかの画面または担当者が先に変更しています${names.length > 0 ? `（${names.join('、')}）` : ''}。` +
      '上書きしないよう、保存しませんでした。編集中の内容を控えてから、ページを開き直してください。',
  );
}

export const notFound = (message: string) => new HttpError(404, message);

// A request body (or query) checked against its schema: the parsed value, or
// a 400 naming the first problem.
export function parseRequest<T>(schema: Schema<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'invalid_request');
  return parsed.data;
}

export function createRouter(): Router {
  return new Router();
}

export const INTERNAL_ERROR_MESSAGE = 'サーバーでエラーが発生しました。しばらくしてから再度お試しください。';

export const DB_UNAVAILABLE_MESSAGE =
  'データベースが応答しないため、処理できませんでした。しばらくしてから再度お試しください。';

// The database didn't answer, or not in time (lib/db.ts's limits) — by error
// code: Postgres.js's own, the socket's, and PostgreSQL's 57014 (canceled by
// statement_timeout) / 57P0x (shutting down) / 53300 (too many connections).
const DB_UNAVAILABLE_CODES = new Set([
  'QUERY_TIMEOUT', 'QUEUE_TIMEOUT', 'CANCEL_UNANSWERED',
  'CONNECT_TIMEOUT', 'CONNECTION_CLOSED', 'CONNECTION_DESTROYED', 'CONNECTION_ENDED',
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENOTFOUND',
  '57014', '57P01', '57P02', '57P03', '53300',
]);

export function isDbUnavailable(err: unknown): boolean {
  return err instanceof Error && DB_UNAVAILABLE_CODES.has(String((err as { code?: unknown }).code));
}

// A row refers to one that is gone (23503): the exam, task or class was
// deleted between the request's checks and its write.
export const DELETED_MEANWHILE_MESSAGE =
  '対象のデータが、ほかの画面または担当者によって削除されたため、保存できませんでした。ページを開き直してください。';

export const errorHandler: ErrorHandler = (err, req, res) => {
  // The client already went away (e.g. a run canceled while it waited for
  // the judge) or a response is under way: nothing useful can be sent.
  if (res.writableEnded) return;
  if (res.headersSent) {
    console.error(`[error] ${req.method} ${req.path} (after the response started):`, err);
    res.destroy();
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error(`[error] ${req.method} ${req.path}:`, err);
  if (isDbUnavailable(err)) {
    res.status(503).json({ error: DB_UNAVAILABLE_MESSAGE });
    return;
  }
  if (err instanceof Error && (err as { code?: unknown }).code === '23503') {
    res.status(409).json({ error: DELETED_MEANWHILE_MESSAGE });
    return;
  }
  res.status(500).json({ error: INTERNAL_ERROR_MESSAGE });
};
