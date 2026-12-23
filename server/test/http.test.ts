import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { expect, spyOn } from './expect.ts';
import { createRouter, DB_UNAVAILABLE_MESSAGE, errorHandler, HttpError, INTERNAL_ERROR_MESSAGE } from '../src/lib/http.ts';
import { createServer, jsonBody, Router, type NextFunction, type Request, type Response } from '../src/lib/web.ts';

// An unhandled rejection terminates the process (Node >= 15): every error a
// handler throws or rejects with must reach errorHandler instead.

let base = '';
let close: () => void = () => {};

before(async () => {
  const router = createRouter();
  router.use(async (req, _res, next) => {
    if (req.relativePath === '/middleware-rejects') throw new Error('middleware boom');
    next();
  });
  router.get('/db-timeout', async () => {
    throw Object.assign(new Error('timed out'), { code: 'QUERY_TIMEOUT' });
  });
  router.get('/async-throws', async () => {
    throw new Error('boom');
  });
  router.get('/sync-throws', () => {
    throw new Error('sync boom');
  });
  router.get('/http-error', async () => {
    throw new HttpError(409, '既に提出済みです。');
  });
  router.get('/middleware-rejects', (_req, res) => {
    res.json({ unreachable: true });
  });
  router.post('/json', (req, res) => {
    res.json(req.body);
  });
  router.get('/ok', [async (_req: Request, _res: Response, next: NextFunction) => next()], (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  const app = new Router();
  app.use(jsonBody({ limit: 100 * 1024 }));
  app.use('/r', router);
  const server = createServer(app, errorHandler).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/r`;
  close = () => server.close();
});

after(() => close());

describe('createRouter + errorHandler', () => {
  it('answers a rejected async handler with a logged 500, and keeps serving', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {});
    const res = await fetch(`${base}/async-throws`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: INTERNAL_ERROR_MESSAGE });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect((await fetch(`${base}/ok`)).status).toBe(200);
  });

  it('answers 503 when the database did not answer', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {});
    const res = await fetch(`${base}/db-timeout`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: DB_UNAVAILABLE_MESSAGE });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it('answers a synchronous throw and an async middleware rejection the same way', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {});
    expect((await fetch(`${base}/sync-throws`)).status).toBe(500);
    expect((await fetch(`${base}/middleware-rejects`)).status).toBe(500);
    log.mockRestore();
  });

  it('answers an HttpError with its status and message, without logging', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {});
    const res = await fetch(`${base}/http-error`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: '既に提出済みです。' });
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('answers malformed JSON with a 400', async () => {
    const res = await fetch(`${base}/json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(res.status).toBe(400);
  });
});
