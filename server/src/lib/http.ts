import { Router, type ErrorRequestHandler, type NextFunction, type Request, type Response } from 'express';

// Express 4 does not catch a rejected promise from an async handler: the
// request hangs and, on Node >= 15, the unhandled rejection terminates the
// whole server (one DB hiccup in any route would end every student's
// session). createRouter() returns a Router whose handlers — route handlers
// and `router.use` middleware alike — forward a thrown error or a rejection
// to next(), where errorHandler (registered last in app.ts) answers it.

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

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

function forwardErrors(arg: unknown): unknown {
  if (Array.isArray(arg)) return arg.map(forwardErrors);
  // A 4-argument function is an error handler; leave it alone.
  if (typeof arg !== 'function' || arg.length === 4) return arg;
  const handler = arg as Handler;
  return function forwarding(req: Request, res: Response, next: NextFunction) {
    try {
      const result = handler(req, res, next);
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        (result as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

const WRAPPED_METHODS = ['all', 'get', 'post', 'put', 'patch', 'delete', 'use'] as const;

export function createRouter(): Router {
  const router = Router();
  for (const method of WRAPPED_METHODS) {
    const original = router[method].bind(router) as (...args: unknown[]) => Router;
    (router as unknown as Record<string, unknown>)[method] = (...args: unknown[]) =>
      original(...args.map(forwardErrors));
  }
  return router;
}

export const INTERNAL_ERROR_MESSAGE = 'サーバーでエラーが発生しました。しばらくしてから再度お試しください。';

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  // The client already went away (e.g. a run canceled while it waited for
  // the judge) or a response is under way: nothing useful can be sent.
  if (res.writableEnded) return;
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  // body-parser's own 4xx errors (malformed JSON, oversized body, …): the
  // same JSON shape as every other error, never Express's HTML page (which
  // outside production includes a stack trace).
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    const type = (err as { type?: unknown }).type;
    const message =
      type === 'entity.too.large'
        ? '送信するデータが大きすぎます。'
        : type === 'entity.parse.failed'
          ? 'リクエストの形式が正しくありません。'
          : 'リクエストを処理できませんでした。';
    res.status(status).json({ error: message });
    return;
  }
  console.error(`[error] ${req.method} ${req.path}:`, err);
  res.status(500).json({ error: INTERNAL_ERROR_MESSAGE });
};
