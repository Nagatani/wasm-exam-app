-- When the settings a practice submission was judged with were read: a change
-- made while the judge ran it is newer than that, though older than
-- "submittedAt". NULL on older rows (then "submittedAt" stands for it).
ALTER TABLE practice_submissions ADD COLUMN "gradedAt" timestamp(3);
