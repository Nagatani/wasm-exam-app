import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { prisma } from './prisma.ts';

// Unambiguous uppercase alphanumeric alphabet (32 chars = 5 bits per char).
// 12 chars formatted as XXXX-XXXX-XXXX yields 60 bits of cryptographic entropy.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 12;
export const RECOVERY_CODE_COUNT = 5;

export function generateRecoveryCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let raw = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    // ALPHABET.length === 32 divides 256 evenly — zero modulo bias.
    raw += ALPHABET[bytes[i]! & 31];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const seen = new Set<string>();
  const codes: string[] = [];
  while (codes.length < count) {
    const code = generateRecoveryCode();
    if (!seen.has(code)) {
      seen.add(code);
      codes.push(code);
    }
  }
  return codes;
}

export function normalizeRecoveryCode(input: string): string {
  return input.replace(/[\s-]+/g, '').toUpperCase();
}

export function hashRecoveryCode(rawCode: string): string {
  const normalized = normalizeRecoveryCode(rawCode);
  return createHash('sha256').update(normalized).digest('hex');
}

function hashesEqual(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Replaces all existing recovery codes for `userId` and returns the new
 * plaintext codes ONCE. Only SHA-256 hashes are stored in the database.
 */
export async function issueRecoveryCodesForUser(
  userId: string,
  count = RECOVERY_CODE_COUNT,
): Promise<string[]> {
  const codes = generateRecoveryCodes(count);
  await prisma.$transaction([
    prisma.recoveryCode.deleteMany({ where: { userId } }),
    prisma.recoveryCode.createMany({
      data: codes.map((code) => ({
        userId,
        codeHash: hashRecoveryCode(code),
      })),
    }),
  ]);
  return codes;
}

export async function getRecoveryCodeStatus(
  userId: string,
): Promise<{ remaining: number; total: number }> {
  const rows = await prisma.recoveryCode.findMany({
    where: { userId },
    select: { usedAt: true },
  });
  const total = rows.length;
  const remaining = rows.filter((r) => r.usedAt === null).length;
  return { remaining, total };
}

/**
 * Verifies `rawCode` against all unused recovery codes for `userId` in
 * constant time and atomically marks the matched row as used.
 */
export async function consumeRecoveryCode(userId: string, rawCode: string): Promise<boolean> {
  const normalized = normalizeRecoveryCode(rawCode);
  if (normalized.length < 8) return false;
  const candidateHash = createHash('sha256').update(normalized).digest('hex');

  const unused = await prisma.recoveryCode.findMany({
    where: { userId, usedAt: null },
    select: { id: true, codeHash: true },
  });

  let matchedId: string | null = null;
  for (const row of unused) {
    if (hashesEqual(row.codeHash, candidateHash)) {
      matchedId = row.id;
    }
  }
  if (!matchedId) return false;

  const updated = await prisma.recoveryCode.updateMany({
    where: { id: matchedId, usedAt: null },
    data: { usedAt: new Date() },
  });
  return updated.count === 1;
}
