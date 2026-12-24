-- Regrading a practice submission (lib/regrade.ts) keeps the verdict it got
-- when it was submitted and stores the new one beside it. "regradedAt" = when
-- the task's settings were read. "currentStatus" / "currentScore" are what
-- counts now: progress, 復習リスト and 演習の状況 read these.
ALTER TABLE "practice_submissions"
  ADD COLUMN "regradedStatus" "SubmissionStatus",
  ADD COLUMN "regradedScore" INTEGER,
  ADD COLUMN "regradedResults" JSONB,
  ADD COLUMN "regradedAt" TIMESTAMP(3);
ALTER TABLE "practice_submissions"
  ADD COLUMN "currentStatus" "SubmissionStatus" NOT NULL
    GENERATED ALWAYS AS (COALESCE("regradedStatus", "overallStatus")) STORED,
  ADD COLUMN "currentScore" INTEGER NOT NULL
    GENERATED ALWAYS AS (COALESCE("regradedScore", "score")) STORED;
