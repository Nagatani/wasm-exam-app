// `import.meta.env` is Vite's; under Node (unit tests) it's undefined and
// paths stay relative.
const API_BASE_URL: string = (import.meta.env ? import.meta.env.VITE_API_BASE_URL : undefined) ?? '';

export class ApiError extends Error {
  status: number;
  /** The whole error response, for one that says more than its message. */
  body: unknown;

  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const NETWORK_ERROR_MESSAGE =
  'サーバーに接続できませんでした。ネットワーク環境を確認し、しばらくしてから再度お試しください。';

const TIMEOUT_MESSAGE =
  'サーバーから応答がありませんでした。ネットワーク環境を確認し、しばらくしてから再度お試しください。';

/** Give up on a request after this long (a connection that never answers). */
export const DEFAULT_TIMEOUT_MS = 30_000;
/** For requests that run code on the judge, or create/transfer a lot. */
export const LONG_TIMEOUT_MS = 10 * 60_000;

export interface ApiRequestInit extends RequestInit {
  timeoutMs?: number;
}

// Called when a request is refused because the session has ended (expired,
// revoked by a teacher, password changed elsewhere). Not for /api/auth/*:
// there a 401 means a wrong password, or the ordinary "not logged in".
let onSessionLost: (() => void) | null = null;

export function setSessionLostHandler(handler: (() => void) | null): void {
  onSessionLost = handler;
}

// The timeout also covers reading the body, where it surfaces as this error.
function isTimeout(err: unknown): boolean {
  return err instanceof Error && err.name === 'TimeoutError';
}

// `fetch` of an API path with the session cookie. When `fetch` itself rejects
// (offline, DNS failure, server unreachable, CORS block, ...) the browser's
// own message ("Failed to fetch") is technical and often in English, so it
// becomes one consistent, localized ApiError instead; status 0 marks "no HTTP
// response at all", distinct from any real status code. Every caller already
// branches on `err instanceof ApiError`.
export async function apiRequest(path: string, options: ApiRequestInit = {}): Promise<Response> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...init } = options;
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      credentials: 'include',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new ApiError(isTimeout(err) ? TIMEOUT_MESSAGE : NETWORK_ERROR_MESSAGE, 0);
  }
  if (res.status === 401 && !path.startsWith('/api/auth/')) onSessionLost?.();
  return res;
}

// A JSON response's body, or an ApiError with the server's `{ error }` (or
// `failureMessage` when there is none).
export async function readJson<T>(res: Response, failureMessage: string): Promise<T> {
  const body = await res.json().catch((err) => {
    if (isTimeout(err)) throw new ApiError(TIMEOUT_MESSAGE, 0);
    return {};
  });
  if (!res.ok) throw new ApiError(body.error ?? failureMessage, res.status, body);
  return body as T;
}

export async function apiFetch<T>(path: string, options: ApiRequestInit = {}): Promise<T> {
  const res = await apiRequest(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  if (res.status === 204) return undefined as T;
  return readJson<T>(res, 'リクエストに失敗しました。');
}

// The file name a download response names in Content-Disposition: the
// RFC 5987 `filename*=UTF-8''…` form (non-ASCII names), else `filename="…"`,
// else `fallback`.
export function filenameFromDisposition(header: string | null, fallback: string): string {
  const utf8 = header?.match(/filename\*=UTF-8''([^;]+)/);
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      // A malformed escape: fall through to the ASCII name.
    }
  }
  return header?.match(/filename="([^"]+)"/)?.[1] ?? fallback;
}

// Hands a blob to the browser as a file download.
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// Downloads a non-JSON response (an export file, a CSV) and saves it under
// the name the server gives. With `body` it is asked for by a POST.
export async function apiDownload(path: string, fallbackFilename: string, failureMessage: string, body?: unknown): Promise<void> {
  const res = await apiRequest(path, {
    timeoutMs: LONG_TIMEOUT_MS,
    ...(body !== undefined && { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  if (!res.ok) await readJson(res, failureMessage);
  saveBlob(await res.blob(), filenameFromDisposition(res.headers.get('Content-Disposition'), fallbackFilename));
}
