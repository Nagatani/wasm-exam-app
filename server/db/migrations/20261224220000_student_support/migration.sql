-- 開始の合言葉 (EXAM only): asked for when a student starts an attempt.
ALTER TABLE "exams" ADD COLUMN "startCode" TEXT;

-- What a student who solved a practice task may read (lib/practiceExplanation.ts).
ALTER TABLE "tasks"
  ADD COLUMN "explanationMarkdown" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "solutionAfterSolved" BOOLEAN NOT NULL DEFAULT false;

-- A teacher's comment on one practice submission, as submission_feedback is
-- for an exam's.
CREATE TABLE "practice_feedback" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "practiceSubmissionId" TEXT NOT NULL,
    "comment" TEXT NOT NULL,
    "authorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "practice_feedback_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "practice_feedback_practiceSubmissionId_fkey" FOREIGN KEY ("practiceSubmissionId")
      REFERENCES "practice_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "practice_feedback_authorId_fkey" FOREIGN KEY ("authorId")
      REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "practice_feedback_practiceSubmissionId_key" ON "practice_feedback"("practiceSubmissionId");
CREATE INDEX "practice_feedback_authorId_idx" ON "practice_feedback"("authorId");
CREATE TRIGGER "practice_feedback_set_updated_at" BEFORE UPDATE ON "practice_feedback"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
