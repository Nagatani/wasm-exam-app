-- A disabled account can't sign in and is left out of the audience of exams
-- it has no records on; its records stay. NULL = active.
ALTER TABLE "users" ADD COLUMN "disabledAt" TIMESTAMP(3);

-- お知らせ: shown to students from this time on. NULL = at once.
ALTER TABLE "announcements" ADD COLUMN "startsAt" TIMESTAMP(3);
