-- New tasks expose AI hints up to stage 2 by default (stage 3 is opened per
-- task by the teacher). Existing tasks keep their setting.
ALTER TABLE "tasks" ALTER COLUMN "aiHintMaxStage" SET DEFAULT 2;
