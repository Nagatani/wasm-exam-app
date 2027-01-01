import { z } from './schema.ts';
import { taskFilesProblem } from '../../../shared/taskFiles.js';
import { testCaseText } from './testCaseText.ts';

/** `files` / `expectedFiles` of a test case, as sent by the editor or read from a file. */
export const testCaseFiles = z
  .array(z.object({ name: z.string(), content: testCaseText }))
  .superRefine((files, ctx) => {
    const message = taskFilesProblem(files);
    if (message) ctx.addIssue({ message });
  });
