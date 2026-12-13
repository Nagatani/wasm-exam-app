-- Test case input / expected output are stored with \n line endings
-- (server/src/lib/testCaseText.ts); convert values saved with \r\n or \r.
UPDATE "test_cases"
SET "input" = regexp_replace("input", E'\r\n?', E'\n', 'g'),
    "expectedOutput" = regexp_replace("expectedOutput", E'\r\n?', E'\n', 'g')
WHERE "input" LIKE E'%\r%' OR "expectedOutput" LIKE E'%\r%';
