-- Whether practice tasks and earlier results may be opened while taking the
-- exam (an open-book exam).
ALTER TABLE "exams" ADD COLUMN "practiceDuringExam" BOOLEAN NOT NULL DEFAULT false;

-- Looked up on every practice request.
CREATE INDEX "exam_attempts_in_progress_idx" ON "exam_attempts"("studentId") WHERE status = 'IN_PROGRESS';

-- A disabled account can't log in: its slip isn't kept.
UPDATE "users" SET "initialPassword" = NULL WHERE "disabledAt" IS NOT NULL;
