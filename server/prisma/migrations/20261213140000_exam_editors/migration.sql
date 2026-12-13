-- AlterTable
ALTER TABLE "users" ADD COLUMN "isAdmin" BOOLEAN NOT NULL DEFAULT false;

-- The bootstrap teacher (the first account, which signup made TEACHER)
-- becomes the administrator.
UPDATE "users" SET "isAdmin" = true
WHERE "id" = (SELECT "id" FROM "users" WHERE "role" = 'TEACHER' ORDER BY "createdAt" ASC, "id" ASC LIMIT 1);

-- CreateTable
CREATE TABLE "exam_editors" (
    "id" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exam_editors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "exam_editors_examId_userId_key" ON "exam_editors"("examId", "userId");

-- AddForeignKey
ALTER TABLE "exam_editors" ADD CONSTRAINT "exam_editors_examId_fkey" FOREIGN KEY ("examId") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_editors" ADD CONSTRAINT "exam_editors_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
