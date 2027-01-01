import type { TaskFile } from '../../shared/taskFiles.js';

/** What a browser run needs of a test case: never an expected output. */
export interface RunnableTestCase {
  id: string;
  input: string;
  // C, Java, Python: in the program's folder when it starts, and the names of the files
  // to read back (ClientTestCaseOutcome.files).
  files?: readonly TaskFile[];
  collect?: readonly string[];
}

export function runnableTestCase(tc: {
  id: string;
  input: string;
  files: readonly TaskFile[];
  expectedFiles: readonly { name: string }[];
}): RunnableTestCase {
  return { id: tc.id, input: tc.input, files: tc.files, collect: tc.expectedFiles.map((f) => f.name) };
}
