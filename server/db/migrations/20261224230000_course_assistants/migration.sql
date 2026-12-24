-- TA (lib/assistants.ts): a student account that may see how far the students
-- of a course are. The role stays STUDENT.
CREATE TABLE "course_assistants" (
    "courseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "course_assistants_pkey" PRIMARY KEY ("courseId", "userId"),
    CONSTRAINT "course_assistants_courseId_fkey" FOREIGN KEY ("courseId")
      REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "course_assistants_userId_fkey" FOREIGN KEY ("userId")
      REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "course_assistants_userId_idx" ON "course_assistants"("userId");
