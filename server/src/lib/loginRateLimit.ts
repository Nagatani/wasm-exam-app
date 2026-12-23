// Brute-force protection for POST /api/auth/login. In-memory, fixed-window
// failure counters — fine because the server runs as a single instance (the
// judge queue in executionQueue.ts makes the same assumption).
//
// Two independent counters are bumped on every failed login:
//   - per (studentNumber, IP): a low cap, so guessing one account's password
//     from one machine is stopped quickly. Keyed by IP too so someone who only
//     knows a classmate's 学籍番号 can't lock that classmate out from their own
//     machine... except from the same IP, which in a NAT'd classroom is
//     unavoidable and accepted.
//   - per IP: a much higher cap (a whole classroom may share one NAT address
//     and legitimately mistype), to stop spraying many accounts from one host.
// A successful login clears the per-account counter only.
//
// Behind a reverse proxy, set TRUST_PROXY (see app.ts) or every request looks
// like it comes from the proxy's address and the per-IP cap becomes global.

import { config } from '../config.ts';

interface Bucket {
  failures: number;
  resetAt: number;
  ip: string;
  // As typed; only on a per-account bucket.
  studentNumber?: string;
}

const buckets = new Map<string, Bucket>();

function limits() {
  return {
    perAccount: config.loginMaxFailures(),
    perIp: config.loginMaxFailuresPerIp(),
    windowMs: config.loginLockoutMinutes() * 60_000,
  };
}

const accountKey = (studentNumber: string, ip: string) => `acct:${studentNumber.toLowerCase()}|${ip}`;
const ipKey = (ip: string) => `ip:${ip}`;

function live(key: string, now: number): Bucket | undefined {
  const b = buckets.get(key);
  if (b && b.resetAt <= now) {
    buckets.delete(key);
    return undefined;
  }
  return b;
}

// Returns the milliseconds until the caller may try again, or 0 if allowed.
export function loginBlockedForMs(studentNumber: string, ip: string, now = Date.now()): number {
  const { perAccount, perIp } = limits();
  let wait = 0;
  const a = live(accountKey(studentNumber, ip), now);
  if (a && a.failures >= perAccount) wait = Math.max(wait, a.resetAt - now);
  const i = live(ipKey(ip), now);
  if (i && i.failures >= perIp) wait = Math.max(wait, i.resetAt - now);
  return wait;
}

export function recordLoginFailure(studentNumber: string, ip: string, now = Date.now()): void {
  const { windowMs } = limits();
  for (const [key, who] of [
    [accountKey(studentNumber, ip), { ip, studentNumber }],
    [ipKey(ip), { ip }],
  ] as const) {
    const b = live(key, now);
    if (b) b.failures += 1;
    else buckets.set(key, { failures: 1, resetAt: now + windowMs, ...who });
  }
  if (buckets.size > 10_000) sweep(now);
}

export function recordLoginSuccess(studentNumber: string, ip: string): void {
  buckets.delete(accountKey(studentNumber, ip));
}

// A teacher's password reset should also lift any lockout on that account,
// from every IP. Returns whether there was anything to clear.
export function clearLoginFailuresFor(studentNumber: string): boolean {
  const prefix = `acct:${studentNumber.toLowerCase()}|`;
  let cleared = false;
  for (const key of buckets.keys()) {
    if (key.startsWith(prefix)) cleared = buckets.delete(key) || cleared;
  }
  return cleared;
}

export interface LoginLock {
  ip: string;
  // null = the whole IP address is locked.
  studentNumber: string | null;
  until: Date;
}

// What is locked right now, the IP addresses first.
export function currentLoginLocks(now = Date.now()): LoginLock[] {
  sweep(now);
  const { perAccount, perIp } = limits();
  return [...buckets.values()]
    .filter((b) => b.failures >= (b.studentNumber === undefined ? perIp : perAccount))
    .map((b) => ({ ip: b.ip, studentNumber: b.studentNumber ?? null, until: new Date(b.resetAt) }))
    .sort((a, b) => (a.studentNumber ?? '').localeCompare(b.studentNumber ?? ''));
}

// Lift per-IP lockout(s) — e.g. when a NAT'd classroom trips the shared IP cap
// during initial password login. If `ip` is provided, clears only that IP; if
// omitted, clears all IP entries. Returns the number of cleared entries.
export function clearIpRateLimit(ip?: string): number {
  if (ip !== undefined) {
    return buckets.delete(ipKey(ip)) ? 1 : 0;
  }
  let cleared = 0;
  for (const key of buckets.keys()) {
    if (key.startsWith('ip:')) {
      buckets.delete(key);
      cleared += 1;
    }
  }
  return cleared;
}

function sweep(now: number): void {
  for (const [key, b] of buckets) {
    if (b.resetAt <= now) buckets.delete(key);
  }
}

// Tests only: the integration suite shares one app process across tests.
export function resetLoginRateLimit(): void {
  buckets.clear();
}
