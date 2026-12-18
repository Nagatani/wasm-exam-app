-- 操作の記録: copies, pastes and leaving the page while a student works on a
-- task, so a teacher can spot answers that weren't written in the editor.
-- One row per exam attempt × task (attemptId set) or per student × practice
-- task (attemptId NULL). The totals count every event; `events` keeps only
-- the latest ones (lib/activityLog.ts caps it, `droppedEvents` counts the rest).
CREATE TABLE "activity_logs" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "studentId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "attemptId" TEXT,
    "copyCount" INTEGER NOT NULL DEFAULT 0,
    "cutCount" INTEGER NOT NULL DEFAULT 0,
    "pageCopyCount" INTEGER NOT NULL DEFAULT 0,
    "internalPasteCount" INTEGER NOT NULL DEFAULT 0,
    "externalPasteCount" INTEGER NOT NULL DEFAULT 0,
    "externalPastedChars" INTEGER NOT NULL DEFAULT 0,
    "leaveCount" INTEGER NOT NULL DEFAULT 0,
    "leaveSeconds" INTEGER NOT NULL DEFAULT 0,
    "droppedEvents" INTEGER NOT NULL DEFAULT 0,
    "events" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_logs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "activity_logs_attemptId_taskId_key" ON "activity_logs"("attemptId", "taskId")
  WHERE "attemptId" IS NOT NULL;
CREATE UNIQUE INDEX "activity_logs_practice_key" ON "activity_logs"("studentId", "taskId")
  WHERE "attemptId" IS NULL;
CREATE INDEX "activity_logs_examId_idx" ON "activity_logs"("examId");

ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_examId_fkey" FOREIGN KEY ("examId") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "exam_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TRIGGER "activity_logs_set_updated_at" BEFORE UPDATE ON "activity_logs"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
