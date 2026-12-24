-- 問題の順番を生徒ごとに変える (EXAM only; lib/taskOrder.ts).
ALTER TABLE "exams" ADD COLUMN "shuffleTasks" BOOLEAN NOT NULL DEFAULT false;

-- 受験した端末 (lib/attemptDevices.ts): from where an attempt was answered, one
-- row per browser and address. Teachers only; goes with the attempt.
CREATE TABLE "attempt_devices" (
    "attemptId" TEXT NOT NULL REFERENCES "exam_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "deviceId" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "userAgent" TEXT NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    PRIMARY KEY ("attemptId", "deviceId", "ip")
);
