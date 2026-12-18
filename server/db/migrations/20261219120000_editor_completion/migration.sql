-- 入力補完: whether the code editor offers completion (each language's
-- keywords and basic functions, plus the words already in the code) on this
-- exam's / practice set's task pages. On by default; a teacher may turn it
-- off per exam.
ALTER TABLE "exams" ADD COLUMN "editorCompletion" BOOLEAN NOT NULL DEFAULT true;
