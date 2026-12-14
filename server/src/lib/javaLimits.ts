import { z } from './schema.ts';
import { JAVA_MEMORY_LIMIT_MB, JAVA_TIME_LIMIT_MS } from '../../../judge/runner/shared/limits.js';

// Schema fields for a test case's Java limits (judge/runner/shared/limits.js).
// The authoring API rejects a value outside [min, max] (the editor keeps
// within it); an imported file is clamped instead, so an export from a
// server with other limits still imports.

const range = (r: { min: number; max: number }, unit: string) =>
  z
    .number()
    .int()
    .min(r.min, `${r.min}${unit}以上で入力してください。`)
    .max(r.max, `${r.max}${unit}以下で入力してください。`);

export const javaTimeLimitMs = range(JAVA_TIME_LIMIT_MS, 'ms');
export const javaMemoryLimitMb = range(JAVA_MEMORY_LIMIT_MB, 'MB');

const clamped = (r: { min: number; max: number }) =>
  z
    .number()
    .int()
    .positive()
    .transform((v) => Math.min(r.max, Math.max(r.min, v)));

export const importedJavaTimeLimitMs = clamped(JAVA_TIME_LIMIT_MS);
export const importedJavaMemoryLimitMb = clamped(JAVA_MEMORY_LIMIT_MB);
