import { createHash, randomBytes } from 'node:crypto';
import { SIGNAL_LIMITS as L } from '../../../shared/attemptSignals.js';
import type { AttemptSignal, SignalKind } from '../../../shared/attemptSignals.js';
import type { AttemptDeviceView } from '../../../shared/apiTypes.js';
import { config } from '../config.ts';
import { getCookie } from './cookies.ts';
import { sql } from './db.ts';
import type { AttemptDevice } from './dbTypes.ts';
import { SESSION_COOKIE_NAME } from './session.ts';
import { groupBy } from './taskQueries.ts';
import type { Request, Response } from './web.ts';

// 受験した端末: the browsers and addresses an exam attempt was answered from,
// for teachers. A browser is told apart by a random id in a cookie set at
// login (it stays after a logout: two students on one PC share it). Clearing
// the cookies or a private window makes a new "device", so it is a hint.

const DEVICE_COOKIE_NAME = 'device_id';
const DEVICE_ID = /^[\w-]{22}$/;
// The longest browsers keep a cookie.
const COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;
// Rows one attempt may take up, whatever a client sends.
const MAX_ROWS = 50;
const MINUTE_MS = 60_000;

/** At login: gives this browser its id, or keeps the one it has. */
export function setDeviceCookie(req: Request, res: Response): void {
  const known = getCookie(req, DEVICE_COOKIE_NAME);
  res.cookie(DEVICE_COOKIE_NAME, known && DEVICE_ID.test(known) ? known : randomBytes(16).toString('base64url'), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: COOKIE_MAX_AGE_MS,
    path: '/',
  });
}

function deviceIdOf(req: Request): string {
  const id = getCookie(req, DEVICE_COOKIE_NAME);
  if (id && DEVICE_ID.test(id)) return id;
  // Logged in before the cookie existed, or it was removed: the login itself.
  const session = getCookie(req, SESSION_COOKIE_NAME) ?? '';
  return `session-${createHash('sha256').update(`device:${session}`).digest('base64url').slice(0, 22)}`;
}

/**
 * Notes where the caller's attempt in progress is being answered from; at most
 * one write a minute per device. Never fails the request it is part of.
 */
export async function recordDevice(req: Request, examId: string): Promise<void> {
  const deviceId = deviceIdOf(req);
  // '' = not recorded.
  const ip = !config.recordClientIp() ? '' : (req.ip ?? '').replace(/^::ffff:(?=\d+\.)/i, '').slice(0, 64);
  const userAgent = (req.headers['user-agent'] ?? '').slice(0, 300);
  const now = new Date();
  try {
    await sql`
      INSERT INTO attempt_devices ("attemptId", "deviceId", ip, "userAgent", "firstSeenAt", "lastSeenAt")
      SELECT a.id, ${deviceId}::text, ${ip}::text, ${userAgent}::text, ${now}::timestamp, ${now}::timestamp
      FROM exam_attempts a
      WHERE a."examId" = ${examId} AND a."studentId" = ${req.user!.id} AND a.status = 'IN_PROGRESS'
        AND (
          (SELECT count(*) FROM attempt_devices d WHERE d."attemptId" = a.id) < ${MAX_ROWS}
          OR EXISTS (SELECT 1 FROM attempt_devices d
            WHERE d."attemptId" = a.id AND d."deviceId" = ${deviceId} AND d.ip = ${ip})
        )
      ON CONFLICT ("attemptId", "deviceId", ip) DO UPDATE
        SET "lastSeenAt" = EXCLUDED."lastSeenAt", "userAgent" = EXCLUDED."userAgent"
        WHERE attempt_devices."lastSeenAt" <= EXCLUDED."lastSeenAt" - interval '1 minute'`;
  } catch (err) {
    console.error('[devices] could not record the device of an attempt:', err);
  }
}

/** Every attempt's devices of an exam, by student. */
export async function examDevices(examId: string): Promise<Map<string, AttemptDeviceView<Date>[]>> {
  const rows = await sql<(AttemptDevice & { studentId: string; attemptNumber: number })[]>`
    SELECT d.*, a."studentId", a."attemptNumber"
    FROM attempt_devices d JOIN exam_attempts a ON a.id = d."attemptId"
    WHERE a."examId" = ${examId} ORDER BY d."firstSeenAt", d."deviceId", d.ip`;
  return new Map(
    [...groupBy(rows, (r) => r.studentId)].map(([studentId, own]) => {
      const ids = [...new Set(own.map((r) => r.deviceId))];
      return [
        studentId,
        own.map(({ attemptNumber, deviceId, ip, userAgent, firstSeenAt, lastSeenAt }) => ({
          attemptNumber,
          device: ids.indexOf(deviceId) + 1,
          ip,
          userAgent,
          firstSeenAt,
          lastSeenAt,
        })),
      ];
    }),
  );
}

/** The addresses' network: an IPv4 /24 or an IPv6 /64, roughly one site. */
export function networkOf(ip: string): string {
  if (!ip.includes(':')) return ip.split('.').slice(0, 3).join('.');
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? [] : Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...zeros, ...right].slice(0, 4).join(':');
}

export type DeviceRow = Pick<AttemptDevice, 'attemptId' | 'deviceId' | 'ip' | 'firstSeenAt' | 'lastSeenAt'> & {
  studentNumber: string;
};

// Two devices open for over a minute at the same time.
function usedTogether(rows: DeviceRow[]): boolean {
  const spans = [...groupBy(rows, (r) => r.deviceId).values()].map((own) => ({
    from: Math.min(...own.map((r) => r.firstSeenAt.getTime())),
    to: Math.max(...own.map((r) => r.lastSeenAt.getTime())),
  }));
  return spans.some((a, i) =>
    spans.slice(i + 1).some((b) => Math.min(a.to, b.to) - Math.max(a.from, b.from) > MINUTE_MS),
  );
}

/** The marks the devices give the attempts of one exam, one attempt per student (pure). */
export function deviceSignals(rows: DeviceRow[]): Map<string, AttemptSignal[]> {
  const attempts = groupBy(rows, (r) => r.attemptId);
  const studentsOf = new Map(
    [...groupBy(rows, (r) => r.deviceId)].map(([id, own]) => [id, new Set(own.map((r) => r.studentNumber))]),
  );
  const isShared = (r: DeviceRow) => studentsOf.get(r.deviceId)!.size > 1;
  const wholeClass = attempts.size >= L.classMinStudents;
  // One class after the other on a PC room's machines is no sign of anything.
  const sharing = [...attempts.values()].filter((own) => own.some(isShared)).length;
  const roomShared = wholeClass && sharing >= attempts.size * L.sharedDeviceMaxShare;
  // The network nearly everyone was in, if there is one ('' = no address recorded).
  const located = rows.filter((r) => r.ip !== '');
  const usual = wholeClass
    ? [...groupBy(located, (r) => networkOf(r.ip))].find(
        ([, own]) => new Set(own.map((r) => r.attemptId)).size >= attempts.size * L.networkShare,
      )?.[0]
    : undefined;

  return new Map(
    [...attempts].map(([attemptId, own]) => {
      const signals: AttemptSignal[] = [];
      const add = (kind: SignalKind, detail: string) => signals.push({ kind, taskIds: [], detail, reviewed: false });
      const devices = new Set(own.map((r) => r.deviceId)).size;
      if (devices > 1) add('SEVERAL_DEVICES', `${devices}台${usedTogether(own) ? '・同時に開いていた時間がある' : ''}`);
      const others = new Set(own.filter(isShared).flatMap((r) => [...studentsOf.get(r.deviceId)!]));
      others.delete(own[0]!.studentNumber);
      if (others.size > 0 && !roomShared) add('SHARED_DEVICE', `${[...others].sort().join('、')} と同じ端末`);
      const elsewhere = new Set(own.filter((r) => r.ip !== '' && networkOf(r.ip) !== usual).map((r) => r.ip));
      if (usual !== undefined && elsewhere.size > 0) add('OTHER_NETWORK', [...elsewhere].join('、'));
      return [attemptId, signals] as const;
    }),
  );
}
