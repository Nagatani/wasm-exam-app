-- The server no longer uses Prisma, which generated ids and maintained
-- "updatedAt" in the client. The database does both from now on.

-- Row ids: a random UUID (as text, like every existing id).
ALTER TABLE "users" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "recovery_codes" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "password_reset_requests" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "courses" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "enrollments" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "exam_time_extensions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "exam_editors" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "exam_attempt_grants" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "sessions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "exams" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "exam_attempts" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "task_drafts" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "tasks" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "test_cases" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "solutions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "submissions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "practice_submissions" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()::text;

-- "updatedAt": set on insert by default, and on every update by a trigger.
CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW."updatedAt" = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE "exams" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "exam_time_extensions" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "exam_attempt_grants" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "task_drafts" ALTER COLUMN "updatedAt" SET DEFAULT CURRENT_TIMESTAMP;

CREATE TRIGGER "exams_set_updated_at" BEFORE UPDATE ON "exams"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER "exam_time_extensions_set_updated_at" BEFORE UPDATE ON "exam_time_extensions"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER "exam_attempt_grants_set_updated_at" BEFORE UPDATE ON "exam_attempt_grants"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER "task_drafts_set_updated_at" BEFORE UPDATE ON "task_drafts"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- tasks.tags was nullable in the database only (the application always
-- treated it as a list).
UPDATE "tasks" SET "tags" = ARRAY[]::TEXT[] WHERE "tags" IS NULL;
ALTER TABLE "tasks" ALTER COLUMN "tags" SET NOT NULL;
