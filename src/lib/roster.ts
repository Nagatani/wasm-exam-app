// Rosters pasted or loaded from a file: one student per line, as plain
// numbers or CSV / TSV exported from a spreadsheet or a 学務 system — which
// may quote fields ("s001","山田 太郎"), start with a BOM, and carry a header
// row in Japanese or English.

const HEADER_FIELD = /^(学籍番号|学生番号|番号|id|student[ _-]?(id|number|no\.?)|studentnumber)$/i;

// One line's fields. CSV quoting ("…", "" for a quote) is honoured; a line
// without a comma or tab is split on whitespace when `splitSpaces`.
function splitLine(line: string, splitSpaces: boolean): string[] {
  if (!/[,\t]/.test(line)) {
    const plain = line.trim().replace(/^"(.*)"$/, '$1');
    return splitSpaces ? plain.split(/\s+/) : [plain];
  }
  const delimiter = line.includes('\t') && !line.includes(',') ? '\t' : /[,\t]/;
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.trim() === '') {
      field = '';
      quoted = true;
    } else if (typeof delimiter === 'string' ? ch === delimiter : delimiter.test(ch)) {
      fields.push(field);
      field = '';
    } else {
      field += ch;
    }
  }
  fields.push(field);
  return fields.map((f) => f.trim());
}

function lines(text: string): string[] {
  return text.replace(/^﻿/, '').split(/\r\n?|\n/);
}

// Split a pasted roster (one-per-line or CSV) into 学籍番号 tokens: the first
// field of each non-empty line.
export function parseRoster(text: string): string[] {
  return lines(text)
    .map((line) => splitLine(line, true)[0] ?? '')
    .filter((s) => s !== '' && !HEADER_FIELD.test(s));
}

// Parse a `学籍番号,氏名` roster (CSV or tab-separated) for account creation.
export function parseAccountRoster(text: string): { studentNumber: string; displayName: string }[] {
  return lines(text)
    .map((line) => {
      const parts = splitLine(line, false);
      return { studentNumber: parts[0] ?? '', displayName: parts.slice(1).join(' ').trim() };
    })
    .filter(
      (r) => r.studentNumber !== '' && r.displayName !== '' && !HEADER_FIELD.test(r.studentNumber),
    );
}
