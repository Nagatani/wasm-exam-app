-- Upper and lower case are the same 学籍番号: "S001" and "s001" can't be two
-- accounts any more. Accounts keep the spelling they were made with.
DO $$
DECLARE
  pairs INT;
BEGIN
  SELECT count(*) INTO pairs FROM (
    SELECT 1 FROM "users" GROUP BY lower("studentNumber") HAVING count(*) > 1
  ) d;
  IF pairs > 0 THEN
    RAISE EXCEPTION '大文字と小文字だけが違う学籍番号が % 組あるため、移行できません。docs/operations.md の「学籍番号の大文字と小文字」の手順で直してから、もう一度実行してください。', pairs;
  END IF;
END $$;

DROP INDEX "users_studentNumber_key";
CREATE UNIQUE INDEX "users_studentNumber_lower_key" ON "users"(lower("studentNumber"));
