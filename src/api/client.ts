// `import.meta.env` is Vite's; under Node (unit tests) it's undefined and
// paths stay relative.
const API_BASE_URL: string = (import.meta.env ? import.meta.env.VITE_API_BASE_URL : undefined) ?? '';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const NETWORK_ERROR_MESSAGE =
  'サーバーに接続できませんでした。ネットワーク環境を確認し、しばらくしてから再度お試しください。';

// `fetch` of an API path with the session cookie. When `fetch` itself rejects
// (offline, DNS failure, server unreachable, CORS block, ...) the browser's
// own message ("Failed to fetch") is technical and often in English, so it
// becomes one consistent, localized ApiError instead; status 0 marks "no HTTP
// response at all", distinct from any real status code. Every caller already
// branches on `err instanceof ApiError`.
export async function apiRequest(path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(`${API_BASE_URL}${path}`, { ...init, credentials: 'include' });
  } catch {
    throw new ApiError(NETWORK_ERROR_MESSAGE, 0);
  }
}

// A JSON response's body, or an ApiError with the server's `{ error }` (or
// `failureMessage` when there is none).
export async function readJson<T>(res: Response, failureMessage: string): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error ?? failureMessage, res.status);
  return body as T;
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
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
// the name the server gives.
export async function apiDownload(path: string, fallbackFilename: string, failureMessage: string): Promise<void> {
  const res = await apiRequest(path);
  if (!res.ok) await readJson(res, failureMessage);
  saveBlob(await res.blob(), filenameFromDisposition(res.headers.get('Content-Disposition'), fallbackFilename));
}
