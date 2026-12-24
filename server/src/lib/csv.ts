import type { Response } from './web.ts';

// A cell a spreadsheet would read as a formula (=, +, -, @, tab, CR first)
// gets a leading ' so it stays text: names and titles come from users
// (e.g. a roster displayName of =HYPERLINK(...)).
const FORMULA_START = /^[=+\-@\t\r]/;

function escapeCsvField(raw: string): string {
  const value = FORMULA_START.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(value)) {
    return '"' + value.replace(/"/g, '""') + '"';
  }
  return value;
}

export function toCsv(rows: string[][]): string {
  return rows.map((row) => row.map(escapeCsvField).join(',')).join('\r\n');
}

// Excel on Windows/macOS misdetects plain UTF-8 CSVs as the system's legacy
// encoding without a BOM, garbling Japanese text — prepend it for any CSV a
// teacher is likely to open directly in Excel.
export const UTF8_BOM = '﻿';

/** Answers with a CSV download; both filename forms, for old and new browsers. */
export function sendCsv(res: Response, file: { csv: string; asciiFilename: string; utf8Filename: string }) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${file.asciiFilename}"; filename*=UTF-8''${encodeURIComponent(file.utf8Filename)}`,
  );
  res.send(file.csv);
}
