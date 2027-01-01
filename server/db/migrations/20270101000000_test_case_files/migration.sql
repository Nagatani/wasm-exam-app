-- Files of a test case (Java tasks, shared/taskFiles.js): [{ name, content }],
-- what the program finds in its folder and what it must leave there.
ALTER TABLE "test_cases" ADD COLUMN "files" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "test_cases" ADD COLUMN "expectedFiles" JSONB NOT NULL DEFAULT '[]';

-- A verdict depends on them too. (The order and whether it is a sample don't
-- change one.)
CREATE OR REPLACE FUNCTION test_case_changes_grading() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."input", NEW."expectedOutput", NEW."timeLimitMs", NEW."memoryLimitMb", NEW."files", NEW."expectedFiles")
       IS NOT DISTINCT FROM
       (OLD."input", OLD."expectedOutput", OLD."timeLimitMs", OLD."memoryLimitMb", OLD."files", OLD."expectedFiles") THEN
      RETURN NULL;
    END IF;
  END IF;
  UPDATE "tasks" SET "gradingChangedAt" = date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC')
  WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."taskId" ELSE NEW."taskId" END;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
