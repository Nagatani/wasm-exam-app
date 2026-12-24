-- 気になる点 a teacher has looked into (lib/signalReviews.ts): one row per
-- graded attempt, or per student × practice set (attemptId NULL). `reviewed`
-- holds "KIND:taskId" ("KIND:" for a mark on the whole attempt); the marks
-- themselves are worked out on every read. Teachers only.
CREATE TABLE "signal_reviews" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text PRIMARY KEY,
    "examId" TEXT NOT NULL REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "studentId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "attemptId" TEXT REFERENCES "exam_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "reviewed" TEXT[] NOT NULL DEFAULT '{}',
    "note" TEXT NOT NULL DEFAULT '',
    "reviewedById" TEXT REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "signal_reviews_attemptId_key" ON "signal_reviews"("attemptId") WHERE "attemptId" IS NOT NULL;
CREATE UNIQUE INDEX "signal_reviews_practice_key" ON "signal_reviews"("examId", "studentId") WHERE "attemptId" IS NULL;
CREATE INDEX "signal_reviews_examId_idx" ON "signal_reviews"("examId");
CREATE TRIGGER "signal_reviews_set_updated_at" BEFORE UPDATE ON "signal_reviews"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
