-- Who saved the row last: named when a colleague's save is refused because of it.
ALTER TABLE exams ADD COLUMN "updatedById" text REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN "updatedById" text REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE test_cases ADD COLUMN "updatedById" text REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE solutions ADD COLUMN "updatedById" text REFERENCES users(id) ON DELETE SET NULL;
