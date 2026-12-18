-- お試し試験: an exam for practising the exam procedure (timer, autosave,
-- final submit). Graded as usual, but left out of the dashboards' averages.
ALTER TABLE "exams" ADD COLUMN "isTrial" BOOLEAN NOT NULL DEFAULT false;

-- お知らせ: a teacher's notice on the students' dashboards, to one course's
-- enrollees or (courseId NULL) to every student, until expiresAt if set.
CREATE TABLE "announcements" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "courseId" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "announcements_courseId_idx" ON "announcements"("courseId");

ALTER TABLE "announcements" ADD CONSTRAINT "announcements_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TRIGGER "announcements_set_updated_at" BEFORE UPDATE ON "announcements"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
