-- PRACTICE: 目安の期限 (submits stay open after it).
-- EXAM: scoresHeld keeps scores and verdicts from the students until a teacher
-- returns them; returnedAt = the last time scores or details were released.
ALTER TABLE "exams"
  ADD COLUMN "dueAt" TIMESTAMP(3),
  ADD COLUMN "scoresHeld" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "returnedAt" TIMESTAMP(3);

-- When the 講評 was last written (submission_feedback has its own updatedAt).
ALTER TABLE "exam_attempts" ADD COLUMN "feedbackAt" TIMESTAMP(3);

-- opensAt now hides a practice set until then; it was ignored before.
UPDATE "exams" SET "opensAt" = NULL, "closesAt" = NULL WHERE "mode" = 'PRACTICE';
