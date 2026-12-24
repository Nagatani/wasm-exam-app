-- 誤答例: programs a teacher expects the test cases to catch. Run with the
-- solution's 検証, never graded and never shown to a student.
CREATE TABLE "wrong_answers" (
    "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
    "taskId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "code" TEXT NOT NULL,
    CONSTRAINT "wrong_answers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "wrong_answers_taskId_fkey" FOREIGN KEY ("taskId")
      REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "wrong_answers_taskId_idx" ON "wrong_answers"("taskId");
