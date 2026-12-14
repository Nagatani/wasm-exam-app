import type { $Enums } from '@prisma/client';
import type { ComparisonMode, Language, OverallStatus } from '../../shared/judging.js';

// The judging wire types are declared once, in shared/judging.d.ts, and used
// by both the server and the frontend. The database enums are Prisma's own
// definitions, so these type assertions make `npm run typecheck:test` (and
// CI) fail the moment the shared unions and the schema drift apart. There is
// nothing to run: the check is the type checker's.
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

export type TypeParity = [
  Assert<Equal<OverallStatus, $Enums.SubmissionStatus>>,
  Assert<Equal<ComparisonMode, $Enums.ComparisonMode>>,
  Assert<Equal<Language, $Enums.Language>>,
];
