-- 試験全体への講評: a teacher's comment on a whole attempt, beside the ones on
-- each submission (submission_feedback).
ALTER TABLE "exam_attempts" ADD COLUMN "feedback" TEXT;

-- 未保存コードの申告 (lib/codeClaims.ts): code that never reached the server
-- before the attempt ended, sent by the student afterwards. A teacher decides;
-- accepting it replaces the graded submission, whose former code and verdict
-- stay in "original" (NULL: nothing had been submitted for the task).
CREATE TYPE "ClaimStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED');
CREATE TABLE "code_claims" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "attemptId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    -- When the student's browser stored it, by that device's clock.
    "savedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "ClaimStatus" NOT NULL DEFAULT 'PENDING',
    "reply" TEXT NOT NULL DEFAULT '',
    "decidedAt" TIMESTAMP(3),
    "original" JSONB,
    CONSTRAINT "code_claims_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "code_claims_attemptId_fkey" FOREIGN KEY ("attemptId")
      REFERENCES "exam_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "code_claims_taskId_fkey" FOREIGN KEY ("taskId")
      REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "code_claims_attemptId_taskId_key" ON "code_claims"("attemptId", "taskId");
CREATE INDEX "code_claims_taskId_idx" ON "code_claims"("taskId");
CREATE INDEX "code_claims_pending_idx" ON "code_claims"("status") WHERE "status" = 'PENDING';
