-- 操作履歴: who did what to grades, exams and accounts (lib/auditLog.ts).
-- Append-only. The names are copied in, so a row still reads after the exam
-- or the account it is about is gone; "examId" is deliberately no foreign key.
CREATE TABLE "audit_logs" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actorId" TEXT,
  "actorLabel" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "examId" TEXT,
  "examTitle" TEXT,
  -- The account it was done to (学籍番号 氏名).
  "subject" TEXT,
  "detail" TEXT NOT NULL DEFAULT '',
  CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "audit_logs_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "audit_logs_at_idx" ON "audit_logs"("at");
CREATE INDEX "audit_logs_examId_at_idx" ON "audit_logs"("examId", "at");
CREATE INDEX "audit_logs_actorId_idx" ON "audit_logs"("actorId");
