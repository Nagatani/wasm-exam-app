// The students' 新着 mark: an exam or practice set published in the last
// NEW_MARK_DAYS that the student hasn't started yet.
export const NEW_MARK_DAYS = 7;

export function isRecentlyPublished(publishedAt: Date | null, now = Date.now()): boolean {
  return publishedAt !== null && now - publishedAt.getTime() < NEW_MARK_DAYS * 24 * 60 * 60 * 1000;
}
