// Prisma's unique-constraint violation (P2002): a concurrent request created
// the same row between our check and our insert.
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';
}
