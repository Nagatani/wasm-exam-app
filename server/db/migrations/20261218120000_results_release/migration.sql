-- Releasing an exam's results to its students: the per-task detail of their
-- own submission (resultsReleased) and the model solutions (solutionsReleased),
-- both turned on by the teacher, off by default and on every copy.
ALTER TABLE "exams" ADD COLUMN "resultsReleased" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "exams" ADD COLUMN "solutionsReleased" BOOLEAN NOT NULL DEFAULT false;

-- A teacher's comment on one submission (one attempt's answer to one task),
-- shown to the student on the result page. Kept out of `submissions`, which
-- is the grading record; deleted with it (差し戻し).
CREATE TABLE "submission_feedback" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "submissionId" TEXT NOT NULL,
    "comment" TEXT NOT NULL,
    "authorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "submission_feedback_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "submission_feedback_submissionId_key" ON "submission_feedback"("submissionId");

ALTER TABLE "submission_feedback" ADD CONSTRAINT "submission_feedback_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "submission_feedback" ADD CONSTRAINT "submission_feedback_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TRIGGER "submission_feedback_set_updated_at" BEFORE UPDATE ON "submission_feedback"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
