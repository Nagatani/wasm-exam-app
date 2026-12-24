-- The task this one was first copied from: the versions of one task over the
-- years, shown as one entry in the task bank. NULL = not a copy. No foreign
-- key: the versions still belong together when the first one is deleted.
ALTER TABLE tasks ADD COLUMN "originId" text;
CREATE INDEX "tasks_originId_idx" ON tasks ("originId");

-- Copies made before: the same title, language and statement.
UPDATE tasks t SET "originId" = g.first
FROM (
  SELECT id, first_value(id) OVER (PARTITION BY title, language, "statementMarkdown" ORDER BY "createdAt", id) AS first
  FROM tasks WHERE trim("statementMarkdown") <> ''
) g
WHERE g.id = t.id AND g.first <> t.id;

-- Whether the students' own copy of their code (自分のコードを保存) has the
-- task statements with it.
ALTER TABLE courses ADD COLUMN "statementsInExport" boolean NOT NULL DEFAULT false;
