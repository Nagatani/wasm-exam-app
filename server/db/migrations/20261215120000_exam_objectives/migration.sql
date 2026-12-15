-- 学習のねらい: what an exam / practice set is meant to teach, written
-- before its tasks. Each task may point at one of its exam's objectives.

-- CreateTable
CREATE TABLE "exam_objectives" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "examId" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    -- 単元 (e.g. 条件分岐); free text, may be empty.
    "unit" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exam_objectives_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "exam_objectives_examId_idx" ON "exam_objectives"("examId");

-- AddForeignKey
ALTER TABLE "exam_objectives" ADD CONSTRAINT "exam_objectives_examId_fkey" FOREIGN KEY ("examId") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TRIGGER "exam_objectives_set_updated_at" BEFORE UPDATE ON "exam_objectives"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- AlterTable: the objective a task serves (same exam; checked by the
-- application). Deleting the objective leaves the task without one.
ALTER TABLE "tasks" ADD COLUMN "objectiveId" TEXT;

-- CreateIndex
CREATE INDEX "tasks_objectiveId_idx" ON "tasks"("objectiveId");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_objectiveId_fkey" FOREIGN KEY ("objectiveId") REFERENCES "exam_objectives"("id") ON DELETE SET NULL ON UPDATE CASCADE;
