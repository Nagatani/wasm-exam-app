-- The last time a reference solution was run against its task's test cases
-- (解答例の検証, lib/solutionCheck.ts): the publish check warns about a
-- solution that was never verified or didn't pass. "checkedKey" is a hash of
-- everything the result depends on, so a later edit makes it unverified.
ALTER TABLE "solutions"
  ADD COLUMN "checkedKey" TEXT,
  ADD COLUMN "checkedPassed" INTEGER,
  ADD COLUMN "checkedTotal" INTEGER;
