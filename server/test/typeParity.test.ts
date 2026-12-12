import { describe, expect, it } from 'vitest';
import type { $Enums } from '@prisma/client';
import type { ComparisonMode, Language, OverallStatus } from '../../shared/judging.js';

// The judging wire types are declared once, in shared/judging.d.ts, and used
// by both the server and the frontend. The database enums are Prisma's own
// definitions, so these compile-time assertions make `npm run typecheck:test`
// (and CI) fail the moment the shared unions and the schema drift apart.
// Nothing here runs meaningfully at runtime; the `it` just gives vitest
// something to report.

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function assertType<_T extends true>(): void {}

assertType<Equals<OverallStatus, $Enums.SubmissionStatus>>();
assertType<Equals<ComparisonMode, $Enums.ComparisonMode>>();
assertType<Equals<Language, $Enums.Language>>();

describe('shared judging types ↔ Prisma enums', () => {
  it('are kept identical (checked at compile time by typecheck:test)', () => {
    expect(true).toBe(true);
  });
});
