-- Which submissions were graded with settings the task no longer has, so the
-- teacher is told to regrade them (lib/regrade.ts).

-- When what a verdict depends on last changed: points, comparison settings,
-- partial credit, test cases. NULL = not since this migration.
ALTER TABLE "tasks" ADD COLUMN "gradingChangedAt" TIMESTAMP(3);

-- When the settings a submission was graded with were read. Existing rows:
-- as submitted.
ALTER TABLE "submissions" ADD COLUMN "gradedAt" TIMESTAMP(3);
UPDATE "submissions" SET "gradedAt" = "submittedAt";
ALTER TABLE "submissions" ALTER COLUMN "gradedAt" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "submissions" ALTER COLUMN "gradedAt" SET NOT NULL;

-- Times are cut, not rounded, to milliseconds: a rounded-up change would be
-- later than a grading that already read it.
--
-- In triggers rather than in the routes, so that no way of editing a test
-- case (single, bulk, deletion, import, plain SQL) can forget it.
CREATE FUNCTION set_grading_changed_at() RETURNS trigger AS $$
BEGIN
  IF (NEW."points", NEW."comparisonMode", NEW."floatTolerance", NEW."allowPartialCredit")
     IS DISTINCT FROM (OLD."points", OLD."comparisonMode", OLD."floatTolerance", OLD."allowPartialCredit") THEN
    NEW."gradingChangedAt" := date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "tasks_set_grading_changed_at" BEFORE UPDATE ON "tasks"
  FOR EACH ROW EXECUTE FUNCTION set_grading_changed_at();

-- The order and whether it is a sample don't change a verdict.
CREATE FUNCTION test_case_changes_grading() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."input", NEW."expectedOutput", NEW."timeLimitMs", NEW."memoryLimitMb")
       IS NOT DISTINCT FROM (OLD."input", OLD."expectedOutput", OLD."timeLimitMs", OLD."memoryLimitMb") THEN
      RETURN NULL;
    END IF;
  END IF;
  UPDATE "tasks" SET "gradingChangedAt" = date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC')
  WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."taskId" ELSE NEW."taskId" END;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "test_cases_change_grading" AFTER INSERT OR UPDATE OR DELETE ON "test_cases"
  FOR EACH ROW EXECUTE FUNCTION test_case_changes_grading();
