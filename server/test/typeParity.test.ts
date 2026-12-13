import { describe, expectTypeOf, it } from 'vitest';
import type { $Enums } from '@prisma/client';
import type { ComparisonMode, Language, OverallStatus } from '../../shared/judging.js';

// The judging wire types are declared once, in shared/judging.d.ts, and used
// by both the server and the frontend. The database enums are Prisma's own
// definitions, so these type assertions make `npm run typecheck:test` (and
// CI) fail the moment the shared unions and the schema drift apart. At
// runtime expectTypeOf does nothing: the check is the type checker's.
describe('shared judging types ↔ Prisma enums', () => {
  it('are identical (checked by typecheck:test)', () => {
    expectTypeOf<OverallStatus>().toEqualTypeOf<$Enums.SubmissionStatus>();
    expectTypeOf<ComparisonMode>().toEqualTypeOf<$Enums.ComparisonMode>();
    expectTypeOf<Language>().toEqualTypeOf<$Enums.Language>();
  });
});
