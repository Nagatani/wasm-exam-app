-- Java's per-test memory limit: default and maximum are now 128MB
-- (judge/runner/shared/limits.js). The judge already caps at the maximum;
-- store what it applies.
ALTER TABLE "test_cases" ALTER COLUMN "memoryLimitMb" SET DEFAULT 128;
UPDATE "test_cases" SET "memoryLimitMb" = 128 WHERE "memoryLimitMb" > 128;
