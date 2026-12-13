// Where to go after logging in: the page the user was sent away from
// (ProtectedRoute passes it as ?next=). Only a same-site path is accepted —
// "//evil.example" or "https://…" would make the login page an open redirect.
export function safeReturnPath(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  if (next === '/login' || next.startsWith('/login?') || next.startsWith('/signup')) return '/';
  return next;
}

// The login URL that brings the user back to `path` afterwards.
export function loginPathFor(path: string): string {
  return path === '/' || path === '' ? '/login' : `/login?next=${encodeURIComponent(path)}`;
}
