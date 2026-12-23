/**
 * `total` points over `count` tasks as evenly as whole points allow; the
 * remainder goes to the last ones, one each (100 over 3 → 33, 33, 34).
 */
export function distributePoints(total: number, count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(total / count);
  const extra = total - base * count;
  return Array.from({ length: count }, (_, i) => base + (i >= count - extra ? 1 : 0));
}
