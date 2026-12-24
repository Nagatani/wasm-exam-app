-- 操作の記録: how often the student ran the code and how many runs weren't AC,
-- and pastes from outside right after coming back to the page. The marks on
-- the results (lib/attemptSignals.ts) are worked out from them.
ALTER TABLE "activity_logs"
  ADD COLUMN "runCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "failedRunCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "pasteAfterLeaveCount" INTEGER NOT NULL DEFAULT 0;
