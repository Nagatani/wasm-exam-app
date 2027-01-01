// Types for taskFiles.js.
import type { Language } from './judging.js';

/** A file as a test case has it: UTF-8 text. */
export interface TaskFile {
  name: string;
  content: string;
}

/** A file a program should have written; null = it didn't. */
export interface ProducedFile {
  name: string;
  content: string | null;
}

export declare const FILE_LANGUAGES: readonly Language[];
/** FILE_LANGUAGES as said to a teacher. */
export declare const FILE_LANGUAGES_LABEL: string;
export declare const MAX_TASK_FILES: number;
export declare const MAX_FILE_NAME_LENGTH: number;
export declare const MAX_FILE_BYTES: number;
export declare function fileNameProblem(name: string): string | null;
export declare function taskFilesProblem(files: readonly TaskFile[]): string | null;
export declare function sameFiles(a: readonly TaskFile[], b: readonly TaskFile[]): boolean;
export declare function withFiles(text: string, files?: readonly ProducedFile[] | null): string;
