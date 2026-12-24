// The server's HTTP layer on node:http — the small part of a web framework
// this app uses, and nothing else:
//
// - Request / Response: node's IncomingMessage / ServerResponse classes
//   (http.createServer builds them), plus params / query / body / user / ip
//   and status() / json() / send() / cookie().
// - Router: handlers and middleware in registration order, routes with
//   `:param` segments, routers mounted under a path prefix. A thrown error or
//   a rejected promise from any handler goes to the server's error handler.
// - jsonBody() / readBody(): request bodies with a size limit.
//
// Its routing rules are the ones the routes were written against: a
// mounted router's `use()` middleware runs for every request under its
// prefix, even one none of its routes answers (it then falls through to the
// next layer); paths match case-insensitively, with an optional trailing
// slash; HEAD runs the GET route.
import http from 'node:http';
import type { User } from './dbTypes.ts';
import { storableText } from '../../../judge/runner/shared/output.js';
import { config } from '../config.ts';
import { HttpError } from './httpError.ts';

export class Request extends http.IncomingMessage {
  // Path without the query string, e.g. `/api/exams/abc`.
  path = '/';
  // The part of `path` below the mount point of the middleware now running
  // (router.use('/uploads', …) sees `/x.png` for `/uploads/x.png`).
  relativePath = '/';
  // The matched route's `:param` values, percent-decoded.
  params: Record<string, string> = {};
  // A repeated key becomes an array.
  query: Record<string, string | string[] | undefined> = {};
  // The parsed JSON body (jsonBody()); `{}` when there was none.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any = {};
  // Set by requireAuth (middleware/auth.ts).
  user?: User;
  // Client address — through TRUST_PROXY hops of X-Forwarded-For (clientIp).
  ip = '';
  bodyRead = false;
}

export interface CookieOptions {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'lax' | 'strict' | 'none';
  maxAge?: number; // milliseconds
  path?: string;
}

export class Response extends http.ServerResponse<Request> {
  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  json(value: unknown): void {
    if (!this.hasHeader('Content-Type')) this.setHeader('Content-Type', 'application/json; charset=utf-8');
    this.send(JSON.stringify(value));
  }

  // A string or bytes as the whole body. Set Content-Type first for anything
  // but plain text.
  send(body: string | Buffer): void {
    if (!this.hasHeader('Content-Type')) this.setHeader('Content-Type', 'text/plain; charset=utf-8');
    this.setHeader('Content-Length', Buffer.byteLength(body));
    this.end(body);
  }

  cookie(name: string, value: string, options: CookieOptions = {}): void {
    const parts = [`${name}=${encodeURIComponent(value)}`];
    if (options.maxAge !== undefined) {
      parts.push(`Max-Age=${Math.floor(options.maxAge / 1000)}`);
      parts.push(`Expires=${new Date(Date.now() + options.maxAge).toUTCString()}`);
    }
    parts.push(`Path=${options.path ?? '/'}`);
    if (options.httpOnly) parts.push('HttpOnly');
    if (options.secure) parts.push('Secure');
    if (options.sameSite) parts.push(`SameSite=${options.sameSite[0].toUpperCase()}${options.sameSite.slice(1)}`);
    this.appendHeader('Set-Cookie', parts.join('; '));
  }

  clearCookie(name: string, options: { path?: string } = {}): void {
    this.appendHeader('Set-Cookie', `${name}=; Path=${options.path ?? '/'}; Expires=Thu, 01 Jan 1970 00:00:00 GMT`);
  }
}

export type NextFunction = (err?: unknown) => void;
export type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
export type ErrorHandler = (err: unknown, req: Request, res: Response) => void;
type HandlerArg = Handler | Router | (Handler | Router)[];

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

function segments(path: string): string[] {
  return path.split('/').filter(Boolean);
}

type Layer =
  | { kind: 'use'; prefix: string[]; handlers: (Handler | Router)[] }
  | { kind: 'route'; method: string; pattern: string[]; handlers: Handler[] };

// Runs `handler`, sending a throw or a rejection to `next`.
function invoke(handler: Handler, req: Request, res: Response, next: NextFunction): void {
  try {
    const result = handler(req, res, next);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      (result as Promise<unknown>).then(undefined, next);
    }
  } catch (err) {
    next(err);
  }
}

// `pattern` against the request path's segments: literal segments compare
// case-insensitively, `:name` takes one segment. null = no match.
function matchRoute(pattern: string[], parts: string[]): Record<string, string> | null {
  if (pattern.length !== parts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i++) {
    const p = pattern[i];
    if (p.startsWith(':')) {
      try {
        params[p.slice(1)] = storableText(decodeURIComponent(parts[i]));
      } catch {
        throw new HttpError(400, 'リクエストの形式が正しくありません。');
      }
    } else if (p.toLowerCase() !== parts[i].toLowerCase()) {
      return null;
    }
  }
  return params;
}

function matchesPrefix(prefix: string[], parts: string[]): boolean {
  return prefix.length <= parts.length && prefix.every((p, i) => p.toLowerCase() === parts[i].toLowerCase());
}

export class Router {
  private readonly layers: Layer[] = [];

  // use([prefix,] ...handlers): middleware, or routers mounted at `prefix`.
  use(...args: [string | HandlerArg, ...HandlerArg[]]): this {
    const prefix = typeof args[0] === 'string' ? segments(args.shift() as string) : [];
    this.layers.push({ kind: 'use', prefix, handlers: (args as HandlerArg[]).flat() });
    return this;
  }

  private route(method: string, path: string, handlers: (Handler | Handler[])[]): this {
    this.layers.push({ kind: 'route', method, pattern: segments(path), handlers: handlers.flat() });
    return this;
  }

  get(path: string, ...handlers: (Handler | Handler[])[]): this {
    return this.route('GET', path, handlers);
  }
  post(path: string, ...handlers: (Handler | Handler[])[]): this {
    return this.route('POST', path, handlers);
  }
  put(path: string, ...handlers: (Handler | Handler[])[]): this {
    return this.route('PUT', path, handlers);
  }
  patch(path: string, ...handlers: (Handler | Handler[])[]): this {
    return this.route('PATCH', path, handlers);
  }
  delete(path: string, ...handlers: (Handler | Handler[])[]): this {
    return this.route('DELETE', path, handlers);
  }

  // Every registered route with its full path, mounted routers included
  // (test/integration/routeContract.test.ts checks them all).
  routes(prefix = ''): { method: string; path: string }[] {
    return this.layers.flatMap((layer) => {
      const at = [prefix, ...(layer.kind === 'use' ? layer.prefix : layer.pattern)].join('/');
      if (layer.kind === 'route') return [{ method: layer.method, path: at }];
      return layer.handlers.flatMap((h) => (h instanceof Router ? h.routes(at) : []));
    });
  }

  // Walks the layers for `parts` (the path below this router's mount point);
  // `done` continues after this router (with an error, or none answered).
  handle(req: Request, res: Response, parts: string[], done: NextFunction): void {
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    let index = 0;
    const next: NextFunction = (err) => {
      if (err !== undefined) return done(err);
      while (index < this.layers.length) {
        const layer = this.layers[index++];
        if (layer.kind === 'use') {
          if (!matchesPrefix(layer.prefix, parts)) continue;
          const rest = parts.slice(layer.prefix.length);
          req.relativePath = `/${rest.join('/')}`;
          return this.runChain(layer.handlers, req, res, rest, next);
        }
        if (layer.method !== method) continue;
        let params: Record<string, string> | null;
        try {
          params = matchRoute(layer.pattern, parts);
        } catch (e) {
          return done(e);
        }
        if (!params) continue;
        req.params = params;
        return this.runChain(layer.handlers, req, res, parts, next);
      }
      done();
    };
    next();
  }

  // Runs handlers one after another (each calls next() to go on); `after`
  // takes over when the last one calls next(), or on any error.
  private runChain(handlers: (Handler | Router)[], req: Request, res: Response, parts: string[], after: NextFunction): void {
    let i = 0;
    const step: NextFunction = (err) => {
      if (err !== undefined) return after(err);
      const h = handlers[i++];
      if (!h) return after();
      if (h instanceof Router) return h.handle(req, res, parts, step);
      invoke(h, req, res, step);
    };
    step();
  }
}

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

function mediaType(req: Request): string {
  return (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
}

function hasBody(req: Request): boolean {
  return req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] ?? 0) > 0;
}

// JSON escapes that may stand for text the database can't store: a NUL or a
// surrogate (raw ones can't occur in UTF-8). Rare, so other bodies skip the walk.
const UNSTORABLE = /\\u(0000|d[89a-f])/i;
const storableValue = (_key: string, value: unknown) => (typeof value === 'string' ? storableText(value) : value);

const TOO_LARGE = '送信するデータが大きすぎます。';

// The whole request body, or an HttpError(413) past `limit` bytes. The rest
// of an oversized body is left unread: node reads and discards it after the
// response, so the client (still sending) gets the 413 instead of a reset.
export function readBody(req: Request, limit: number): Promise<Buffer> {
  req.bodyRead = true;
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) return Promise.reject(new HttpError(413, TOO_LARGE));
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        cleanup();
        req.pause();
        reject(new HttpError(413, TOO_LARGE));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      cleanup();
      resolve(Buffer.concat(chunks));
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

// Parses a JSON object/array body of one of `types` into req.body. Any other
// request goes on untouched (body `{}`), so a later handler may read it.
export function jsonBody({ limit, types = ['application/json'] }: { limit: number; types?: string[] }): Handler {
  return async (req, _res, next) => {
    if (req.bodyRead || !hasBody(req) || !types.includes(mediaType(req))) return next();
    const text = (await readBody(req, limit)).toString('utf8');
    const first = text.trimStart()[0];
    if (first === undefined) return next();
    if (first !== '{' && first !== '[') throw new HttpError(400, 'リクエストの形式が正しくありません。');
    try {
      req.body = JSON.parse(text, UNSTORABLE.test(text) ? storableValue : undefined);
    } catch {
      throw new HttpError(400, 'リクエストの形式が正しくありません。');
    }
    next();
  };
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

// The client address: the socket's, or — behind `hops` trusted reverse
// proxies (TRUST_PROXY) — the X-Forwarded-For entry that many hops back.
export function clientIp(socketAddress: string, forwardedFor: string | string[] | undefined, hops: number): string {
  const forwarded = (Array.isArray(forwardedFor) ? forwardedFor.join(',') : (forwardedFor ?? ''))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .reverse();
  // Nearest first: the socket peer, then each proxy's view of its client.
  const chain = [socketAddress, ...forwarded];
  return chain[Math.min(hops, chain.length - 1)];
}

function prepare(req: Request): void {
  const url = new URL(req.url ?? '/', 'http://localhost');
  req.path = url.pathname;
  const query: Record<string, string | string[]> = {};
  for (const [key, raw] of url.searchParams) {
    const value = storableText(raw);
    const prev = query[key];
    query[key] = prev === undefined ? value : Array.isArray(prev) ? [...prev, value] : [prev, value];
  }
  req.query = query;
  req.ip = clientIp(req.socket.remoteAddress ?? '', req.headers['x-forwarded-for'], config.trustProxy());
}

// An http.Server running `router`: errors go to `onError`, a request no
// layer answered gets a plain 404. Call listen() on it.
export function createServer(router: Router, onError: ErrorHandler): http.Server<typeof Request, typeof Response> {
  return http.createServer({ IncomingMessage: Request, ServerResponse: Response }, (req, res) => {
    const fail = (err: unknown) => {
      try {
        onError(err, req, res);
      } catch (e) {
        console.error('[error] the error handler failed:', e);
        if (!res.headersSent) res.statusCode = 500;
        res.end();
      }
    };
    try {
      prepare(req);
    } catch {
      fail(new HttpError(400, 'リクエストの形式が正しくありません。'));
      return;
    }
    router.handle(req, res, segments(req.path), (err) => {
      if (err !== undefined) return fail(err);
      if (!res.headersSent) res.status(404).end();
    });
  });
}
