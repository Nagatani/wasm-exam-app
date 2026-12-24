-- この生徒の受付終了: a later closing time for one student (a make-up exam),
-- in place of the exam's.
CREATE TABLE "exam_late_access" (
    "examId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "closesAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "exam_late_access_pkey" PRIMARY KEY ("examId", "studentId"),
    CONSTRAINT "exam_late_access_examId_fkey" FOREIGN KEY ("examId")
      REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "exam_late_access_studentId_fkey" FOREIGN KEY ("studentId")
      REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "exam_late_access_studentId_idx" ON "exam_late_access"("studentId");

-- 受験中の連絡: what a teacher tells everyone taking an exam, shown on the
-- answering pages (lib/examNotices.ts).
CREATE TABLE "exam_notices" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "examId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "exam_notices_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exam_notices_examId_fkey" FOREIGN KEY ("examId")
      REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "exam_notices_createdById_fkey" FOREIGN KEY ("createdById")
      REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "exam_notices_examId_idx" ON "exam_notices"("examId", "createdAt");
