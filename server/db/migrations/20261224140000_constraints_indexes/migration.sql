-- What the code takes for granted, guaranteed by the database: one submission
-- per attempt and task, one pending reset request per account, and values in
-- the ranges the API accepts. (That a timed exam has a time limit stays the
-- API's check: a practice set has none.)

-- A second pending request says nothing the first doesn't: keep the oldest.
DELETE FROM "password_reset_requests" r
USING "password_reset_requests" older
WHERE r."status" = 'PENDING' AND older."status" = 'PENDING' AND r."userId" = older."userId"
  AND (older."createdAt", older."id") < (r."createdAt", r."id");
CREATE UNIQUE INDEX "password_reset_requests_pending_key" ON "password_reset_requests"("userId")
  WHERE "status" = 'PENDING';

CREATE UNIQUE INDEX "submissions_attemptId_taskId_key" ON "submissions"("attemptId", "taskId")
  WHERE "attemptId" IS NOT NULL;

ALTER TABLE "exams"
  ADD CONSTRAINT "exams_timeLimitMinutes_check" CHECK ("timeLimitMinutes" > 0),
  ADD CONSTRAINT "exams_maxAttempts_check" CHECK ("maxAttempts" > 0);
ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_points_check" CHECK ("points" >= 0),
  ADD CONSTRAINT "tasks_floatTolerance_check" CHECK ("floatTolerance" > 0),
  ADD CONSTRAINT "tasks_aiHintMaxStage_check" CHECK ("aiHintMaxStage" BETWEEN 1 AND 3);
ALTER TABLE "test_cases"
  ADD CONSTRAINT "test_cases_limits_check" CHECK ("timeLimitMs" > 0 AND "memoryLimitMb" > 0);
ALTER TABLE "exam_attempts"
  ADD CONSTRAINT "exam_attempts_attemptNumber_check" CHECK ("attemptNumber" > 0),
  ADD CONSTRAINT "exam_attempts_score_check" CHECK ("score" >= 0);
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_score_check" CHECK ("score" >= 0);
ALTER TABLE "practice_submissions" ADD CONSTRAINT "practice_submissions_score_check" CHECK ("score" >= 0);
ALTER TABLE "exam_time_extensions" ADD CONSTRAINT "exam_time_extensions_extraMinutes_check" CHECK ("extraMinutes" >= 0);
ALTER TABLE "exam_attempt_grants" ADD CONSTRAINT "exam_attempt_grants_extraAttempts_check" CHECK ("extraAttempts" >= 0);

-- Foreign keys without an index: deleting a task would scan the whole table.
CREATE INDEX "activity_logs_taskId_idx" ON "activity_logs"("taskId");
CREATE INDEX "practice_notes_taskId_idx" ON "practice_notes"("taskId");
-- Covered by another index's leading columns: the unique (examId, studentId,
-- attemptNumber), (examId, studentId), and the new (attemptId, taskId).
DROP INDEX IF EXISTS "exam_attempts_examId_studentId_idx";
DROP INDEX IF EXISTS "submissions_examId_idx";
DROP INDEX IF EXISTS "submissions_attemptId_idx";
