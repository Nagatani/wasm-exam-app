import { taskFilesProblem, type TaskFile } from '../../shared/taskFiles.js';
import { JAVA_MEMORY_LIMIT_MB, JAVA_TIME_LIMIT_MS, type LimitRange } from '../../judge/runner/shared/limits.js';

export interface BulkTestCase {
  input: string;
  expectedOutput: string;
  isSample: boolean;
  // Java only; absent = the default.
  timeLimitMs?: number;
  memoryLimitMb?: number;
  // JSON only (shared/taskFiles.js); absent = none.
  files?: TaskFile[];
  expectedFiles?: TaskFile[];
}

export type BulkFormat = 'standard' | 'csv' | 'json';

// JSON whose first key looks like a list of test cases, or a CSV / TSV header
// row. In the standard format either would be read as one case's input.
const LOOKS_LIKE_JSON = /^\s*(\[\s*\{|\{)[\s\S]*"(input|expectedOutput|testCases|cases)"\s*:/;
const LOOKS_LIKE_CSV_HEADER = /^\s*"?(input|stdin)"?\s*[,\t]/i;

/** The format `text` seems to be in, judging by its content alone. */
export function guessFormat(text: string): BulkFormat {
  const body = text.replace(/^\uFEFF/, '');
  if (LOOKS_LIKE_JSON.test(body)) return 'json';
  if (LOOKS_LIKE_CSV_HEADER.test(body)) return 'csv';
  return 'standard';
}

/** The format of a loaded file: by its extension, else by its content. */
export function formatOfFile(fileName: string, text: string): BulkFormat {
  if (/\.json$/i.test(fileName)) return 'json';
  if (/\.(csv|tsv)$/i.test(fileName)) return 'csv';
  return guessFormat(text);
}

// A limit read from a file: the nearest one the judge applies (an exam's
// import does the same), or undefined when the file has none.
function readLimit(value: unknown, range: LimitRange): number | undefined {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
  return Math.min(range.max, Math.max(range.min, Math.round(n)));
}

function limitsOf(time: unknown, memory: unknown): Pick<BulkTestCase, 'timeLimitMs' | 'memoryLimitMb'> {
  const timeLimitMs = readLimit(time, JAVA_TIME_LIMIT_MS);
  const memoryLimitMb = readLimit(memory, JAVA_MEMORY_LIMIT_MB);
  return {
    ...(timeLimitMs !== undefined ? { timeLimitMs } : {}),
    ...(memoryLimitMb !== undefined ? { memoryLimitMb } : {}),
  };
}

// Bulk import format: cases separated by a line `===`; within
// a case, input and expected are separated by the first line
// `---` (either side may be empty); a first line of exactly `@sample` marks
// the case as a sample. Line endings are normalized to \n first (a file
// saved on Windows would otherwise keep \r inside every value).
export function parseBulkCases(text: string): BulkTestCase[] {
  const blocks: string[][] = [[]];
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (line.trimEnd() === '===') blocks.push([]);
    else blocks[blocks.length - 1].push(line);
  }
  return blocks
    .map((lines) => {
      // Blank lines before a case, and whitespace after it, are dropped.
      const start = lines.findIndex((l) => l.trim() !== '');
      const end = lines.slice(Math.max(start, 0)).join('\n').replace(/\s+$/, '');
      return end === '' ? null : end.split('\n');
    })
    .filter((lines): lines is string[] => lines !== null)
    .map((lines) => {
      let body = lines;
      let isSample = false;
      if (body[0].trim() === '@sample') {
        isSample = true;
        body = body.slice(1);
      }
      const sep = body.findIndex((l) => l.trimEnd() === '---');
      if (sep === -1) return { input: body.join('\n'), expectedOutput: '', isSample };
      return {
        input: body.slice(0, sep).join('\n'),
        expectedOutput: body.slice(sep + 1).join('\n'),
        isSample,
      };
    })
    .filter((c) => c.input !== '' || c.expectedOutput !== '' || c.isSample);
}

function detectDelimiter(text: string): ',' | '\t' {
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === '\t') return '\t';
      if (ch === '\n' || ch === '\r') break;
    }
  }
  return ',';
}

function parseDelimitedRows(text: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else if (ch === '\r' && text[i + 1] === '\n') {
        field += '\n';
        i++;
      } else {
        field += ch;
      }
      continue;
    }

    if (!fieldStarted && ch === '"') {
      inQuotes = true;
      fieldStarted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
      fieldStarted = false;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      fieldStarted = false;
    } else {
      field += ch;
      fieldStarted = true;
    }
  }

  if (fieldStarted || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function parseSampleFlag(raw: string | undefined): boolean {
  if (!raw) return false;
  const v = raw.trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'yes' || v === 'sample' || v === 'サンプル';
}

// Parses CSV or TSV (auto-detected by whether the first row contains an
// unquoted tab). Supports RFC 4180 double-quoted multiline fields and optional
// header rows (e.g. `input,expectedOutput,isSample`).
export function parseCsvTsvCases(text: string): BulkTestCase[] {
  const cleaned = text.replace(/^\uFEFF/, '');
  if (cleaned.trim() === '') return [];

  const delimiter = detectDelimiter(cleaned);
  const rawRows = parseDelimitedRows(cleaned, delimiter).filter((r) =>
    r.some((cell) => cell.trim() !== ''),
  );
  if (rawRows.length === 0) return [];

  let inputIdx = 0;
  let expectedIdx = 1;
  let sampleIdx = 2;
  // Only by their header names: a fourth column of a file without one could
  // be anything.
  let timeIdx = -1;
  let memoryIdx = -1;
  let startRow = 0;

  const firstRowNormalized = rawRows[0].map((cell) => cell.trim().toLowerCase());
  if (
    firstRowNormalized[0] === 'input' ||
    firstRowNormalized[0] === 'stdin' ||
    firstRowNormalized.includes('expectedoutput') ||
    firstRowNormalized.includes('expected_output')
  ) {
    startRow = 1;
    const foundInput = firstRowNormalized.findIndex((h) => h === 'input' || h === 'stdin');
    const foundExpected = firstRowNormalized.findIndex(
      (h) => h === 'expectedoutput' || h === 'expected_output' || h === 'expected' || h === 'stdout',
    );
    const foundSample = firstRowNormalized.findIndex(
      (h) => h === 'issample' || h === 'is_sample' || h === 'sample',
    );
    if (foundInput !== -1) inputIdx = foundInput;
    if (foundExpected !== -1) expectedIdx = foundExpected;
    if (foundSample !== -1) sampleIdx = foundSample;
    timeIdx = firstRowNormalized.indexOf('timelimitms');
    memoryIdx = firstRowNormalized.indexOf('memorylimitmb');
  }

  const cases: BulkTestCase[] = [];
  for (let i = startRow; i < rawRows.length; i++) {
    const r = rawRows[i];
    cases.push({
      input: r[inputIdx] ?? '',
      expectedOutput: r[expectedIdx] ?? '',
      isSample: parseSampleFlag(r[sampleIdx]),
      ...limitsOf(r[timeIdx], r[memoryIdx]),
    });
  }
  return cases;
}

// A case's `files` / `expectedFiles`, left out when there are none.
function filesOf(rec: Record<string, unknown>, nth: number): Pick<BulkTestCase, 'files' | 'expectedFiles'> {
  const found: Pick<BulkTestCase, 'files' | 'expectedFiles'> = {};
  for (const key of ['files', 'expectedFiles'] as const) {
    const list = rec[key] ?? [];
    const valid = Array.isArray(list) && list.every((f) => typeof f?.name === 'string' && typeof f.content === 'string');
    if (!valid) throw new Error(`${nth}件目の ${key} は { name, content } の配列である必要があります。`);
    const files = (list as TaskFile[]).map(({ name, content }) => ({ name, content }));
    const problem = taskFilesProblem(files);
    if (problem) throw new Error(`${nth}件目: ${problem}`);
    if (files.length > 0) found[key] = files;
  }
  return found;
}

// Parses a JSON array of `{ input, expectedOutput?, isSample? }` objects (or an
// object containing a `testCases` / `cases` array). Throws on malformed JSON or
// invalid item shapes so the caller can show an inline parse error.
export function parseJsonCases(text: string): BulkTestCase[] {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (trimmed === '') return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('JSONの構文が正しくありません。');
  }

  let items: unknown;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.testCases)) items = obj.testCases;
    else if (Array.isArray(obj.cases)) items = obj.cases;
  }

  if (!Array.isArray(items)) {
    throw new Error('JSONは配列（または testCases / cases 配列を含むオブジェクト）である必要があります。');
  }

  return items.map((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`${idx + 1}件目がオブジェクトではありません。`);
    }
    const rec = item as Record<string, unknown>;
    if (rec.input !== undefined && typeof rec.input !== 'string') {
      throw new Error(`${idx + 1}件目の input は文字列である必要があります。`);
    }
    if (rec.expectedOutput !== undefined && typeof rec.expectedOutput !== 'string') {
      throw new Error(`${idx + 1}件目の expectedOutput は文字列である必要があります。`);
    }
    if (rec.isSample !== undefined && typeof rec.isSample !== 'boolean') {
      throw new Error(`${idx + 1}件目の isSample は真偽値（true / false）である必要があります。`);
    }
    return {
      input: (rec.input as string | undefined) ?? '',
      expectedOutput: (rec.expectedOutput as string | undefined) ?? '',
      isSample: (rec.isSample as boolean | undefined) ?? false,
      ...limitsOf(rec.timeLimitMs, rec.memoryLimitMb),
      ...filesOf(rec, idx + 1),
    };
  });
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

// `withLimits`: a Java task's, whose time / memory limits are in effect.
export function exportCasesToCsv(cases: readonly BulkTestCase[], withLimits = false): string {
  const lines = [`input,expectedOutput,isSample${withLimits ? ',timeLimitMs,memoryLimitMb' : ''}`];
  for (const tc of cases) {
    lines.push(
      [
        escapeCsvCell(tc.input),
        escapeCsvCell(tc.expectedOutput),
        tc.isSample ? 'true' : 'false',
        ...(withLimits ? [tc.timeLimitMs ?? '', tc.memoryLimitMb ?? ''] : []),
      ].join(','),
    );
  }
  return lines.join('\n');
}

export function exportCasesToJson(cases: readonly BulkTestCase[], withLimits = false): string {
  return JSON.stringify(
    cases.map(({ input, expectedOutput, isSample, timeLimitMs, memoryLimitMb, files, expectedFiles }) => ({
      input,
      expectedOutput,
      isSample,
      ...(withLimits ? { timeLimitMs, memoryLimitMb } : {}),
      ...(files?.length ? { files } : {}),
      ...(expectedFiles?.length ? { expectedFiles } : {}),
    })),
    null,
    2,
  );
}
