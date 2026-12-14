import { Router, type ErrorHandler } from './web.ts';
import type { Schema } from './schema.ts';

// Errors from route handlers and middleware — a throw or a rejected promise —
// reach errorHandler (the server's error handler, see app.ts): lib/web.ts's
// Router forwards them, so one failing request never takes the process down.

// An expected failure with a status and a user-facing message, thrown from
// lib/ or a route: errorHandler answers `{ error: message }` with `status`.
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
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
  res.status(500).json({ error: INTERNAL_ERROR_MESSAGE });
};
