// The students' 新着 mark: an exam or practice set published in the last
// NEW_MARK_DAYS that the student hasn't started yet.
const NEW_MARK_DAYS = 7;

/** `opensAt`: for one published in advance, new counts from its opening. */
export function isRecentlyPublished(publishedAt: Date | null, opensAt: Date | null, now = Date.now()): boolean {
  return publishedAt !== null && now - Math.max(publishedAt.getTime(), opensAt?.getTime() ?? 0) < NEW_MARK_DAYS * 24 * 60 * 60 * 1000;
}
