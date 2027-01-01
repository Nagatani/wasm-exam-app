import { producedFile } from '../../judge/runner/shared/output.js';
import type { ProducedFile } from '../../shared/taskFiles.js';

// The files a program left in the in-memory file system of Demitasse (Java),
// Pyodide (Python), @wasmer/sdk (C) or jsFiles.js (JS / TS) after a 実行, cut
// down to what the page shows. These stay in the browser; only the files a test case expects (readProducedFile) go with its outcome.

export interface WrittenFile {
  // Relative to the program's folder (`out.txt`), absolute elsewhere (`/tmp/…`).
  name: string;
  size: number;
  // 'text' as UTF-8, 'binary' as hexadecimal bytes.
  kind: 'text' | 'binary';
  content: string;
  // `content` is only the beginning.
  truncated: boolean;
}

export interface WrittenFiles {
  files: WrittenFile[];
  // Files beyond MAX_WRITTEN_FILES, not in `files`.
  omitted: number;
}

// The part of DemitasseSession used here; pythonFiles() (pyodideProgram.js)
// gives the same of Pyodide, createJsFiles() of JS / TS, cRun.worker.ts of the SDK's sandbox.
interface FileSource {
  file_names(): string[];
  read_file(path: string): Uint8Array | undefined;
}

export const MAX_WRITTEN_FILES = 20;
export const MAX_TEXT_BYTES = 10_000;
export const MAX_BINARY_BYTES = 256;

/**
 * The session's files, or null when the program left none. The test case's
 * input files (`given`) count only when the program changed them.
 */
export function collectWrittenFiles(
  session: FileSource,
  given: readonly { name: string; bytes: Uint8Array }[] = [],
): WrittenFiles | null {
  const untouched = ({ name, bytes }: { name: string; bytes: Uint8Array }) => {
    const now = session.read_file(name);
    return now !== undefined && now.length === bytes.length && now.every((b, i) => b === bytes[i]);
  };
  const unchanged = new Set(given.filter(untouched).map((f) => f.name));
  const names = session.file_names().filter((name) => !unchanged.has(name));
  if (names.length === 0) return null;
  const files = names.slice(0, MAX_WRITTEN_FILES).map((name) => describeFile(name, session.read_file(name) ?? new Uint8Array()));
  return { files, omitted: names.length - files.length };
}

/** An expected file as the judge reads it: UTF-8, up to the output limit. */
export function readProducedFile(session: Pick<FileSource, 'read_file'>, name: string): ProducedFile {
  return producedFile(name, session.read_file(name));
}

export function describeFile(name: string, bytes: Uint8Array): WrittenFile {
  const size = bytes.length;
  const text = decodeStart(bytes);
  if (text !== null) return { name, size, kind: 'text', content: text, truncated: size > MAX_TEXT_BYTES };
  const content = Array.from(bytes.subarray(0, MAX_BINARY_BYTES), (b) => b.toString(16).padStart(2, '0')).join(' ');
  return { name, size, kind: 'binary', content, truncated: size > MAX_BINARY_BYTES };
}

// null for bytes that aren't text: not UTF-8, or with control characters.
function decodeStart(bytes: Uint8Array): string | null {
  const isCut = bytes.length > MAX_TEXT_BYTES;
  try {
    // `stream`: a character split by the cut is left out, not an error.
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, MAX_TEXT_BYTES), { stream: isCut });
    return /[^\P{Cc}\t\n\r]/u.test(text) ? null : text;
  } catch {
    return null;
  }
}
