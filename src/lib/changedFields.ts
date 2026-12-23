/**
 * The fields of a form that differ from what was loaded, and what those held
 * then (`expected`). Only these are saved, so another person's change to the
 * other fields stays; the server answers 409 when one of them no longer holds
 * its `expected` value instead of undoing that change.
 */
export function changedFields<T extends object>(saved: Partial<NoInfer<T>>, current: T): Partial<T> & { expected: Partial<T> } {
  const keys = (Object.keys(current) as (keyof T)[]).filter(
    (key) => JSON.stringify(current[key] ?? null) !== JSON.stringify(saved[key] ?? null),
  );
  const pick = (from: Partial<T>) =>
    Object.fromEntries(keys.map((key) => [key, from[key] ?? null])) as Partial<T>;
  return { ...pick(current), expected: pick(saved) };
}
