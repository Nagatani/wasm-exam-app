-- When an exam / practice set was last published (DRAFT → PUBLISHED), for the
-- students' 新着 mark. Set by the database so every path that publishes is
-- covered; existing published rows get their last update as an estimate.
ALTER TABLE "exams" ADD COLUMN "publishedAt" TIMESTAMP(3);
UPDATE "exams" SET "publishedAt" = "updatedAt" WHERE status = 'PUBLISHED';

CREATE FUNCTION set_published_at() RETURNS trigger AS $$
BEGIN
  IF NEW.status = 'PUBLISHED' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'PUBLISHED') THEN
    NEW."publishedAt" = CURRENT_TIMESTAMP;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "exams_set_published_at" BEFORE INSERT OR UPDATE ON "exams"
  FOR EACH ROW EXECUTE FUNCTION set_published_at();

-- A student's own note on a practice task (つまずいたところ, 気づいたこと):
-- private to that student, never shown to teachers.
CREATE TABLE "practice_notes" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "studentId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "practice_notes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "practice_notes_studentId_taskId_key" ON "practice_notes"("studentId", "taskId");

ALTER TABLE "practice_notes" ADD CONSTRAINT "practice_notes_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "practice_notes" ADD CONSTRAINT "practice_notes_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TRIGGER "practice_notes_set_updated_at" BEFORE UPDATE ON "practice_notes"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
