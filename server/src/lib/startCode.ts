import { HttpError } from './http.ts';

// 開始の合言葉 (exams.startCode): read out in the room, typed by the student
// to start an attempt. It isn't proof of being there, only a common start.

const MAX_WRONG = 5;
const WAIT_MS = 60_000;

// Wrong codes in a row, by student and exam. In memory, like the login limit.
const wrong = new Map<string, { count: number; until: number }>();

// Full-width letters, case and spaces don't matter: it is typed from hearing.
const normalize = (code: string) => code.normalize('NFKC').replace(/\s/g, '').toLowerCase();

export function assertStartCode(
  exam: { id: string; startCode: string | null },
  userId: string,
  given: string | undefined,
  now = Date.now(),
): void {
  if (!exam.startCode) return;
  const key = `${exam.id}|${userId}`;
  const tries = wrong.get(key);
  if (tries && tries.until > now) {
    const seconds = Math.ceil((tries.until - now) / 1000);
    throw new HttpError(429, `合言葉を続けて間違えたため、${seconds}秒待ってから入力してください。`);
  }
  if (!given?.trim()) throw new HttpError(403, '開始の合言葉を入力してください。');
  if (normalize(given) === normalize(exam.startCode)) {
    wrong.delete(key);
    return;
  }
  const count = (tries?.count ?? 0) + 1;
  if (wrong.size > 10_000) wrong.clear();
  wrong.set(key, count >= MAX_WRONG ? { count: 0, until: now + WAIT_MS } : { count, until: 0 });
  throw new HttpError(403, '合言葉が違います。先生の指示を確認してください。');
}
