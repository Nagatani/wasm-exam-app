// Rosters pasted or loaded from a file: one student per line, as plain
// numbers or CSV / TSV exported from a spreadsheet or a 学務 system — which
// may quote fields ("s001","山田 太郎"), start with a BOM, and carry a header
// row in Japanese or English.

import { normalizeStudentNumber, STUDENT_NUMBER_PATTERN, studentNumberKey } from '../../shared/studentNumber.js';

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

export interface RosterProblem {
  // 1-based line of the pasted text.
  line: number;
  text: string;
  reason: string;
}

export interface RosterRow {
  studentNumber: string;
  // Empty when only numbers were asked for.
  displayName: string;
}

export interface Roster {
  rows: RosterRow[];
  // Lines left out, and why; blank lines and the header aren't listed.
  problems: RosterProblem[];
  // Lines with more columns than the two that are read.
  extraColumns: boolean;
}

// Reads a roster, one student per line: the first column is the 学籍番号
// (normalized: full-width characters become half-width), the second — with
// `names` — the 氏名. Further columns (フリガナ, 学科…) are ignored.
export function readRoster(text: string, { names }: { names: boolean }): Roster {
  const rows: RosterRow[] = [];
  const problems: RosterProblem[] = [];
  const seen = new Set<string>();
  let extraColumns = false;
  lines(text).forEach((line, i) => {
    const fields = splitLine(line, !names);
    if (fields.every((f) => f === '')) return;
    if (HEADER_FIELD.test(fields[0])) return;
    const studentNumber = normalizeStudentNumber(fields[0]);
    const displayName = names ? (fields[1] ?? '') : '';
    const reason = !studentNumber
      ? '学籍番号がありません'
      : names && fields.length < 2
        ? '「学籍番号,氏名」の形ではありません'
        : !STUDENT_NUMBER_PATTERN.test(studentNumber)
          ? '学籍番号の形式が違います（半角の英数字・ハイフン・アンダースコア、3〜32文字）'
          : names && !displayName
            ? '氏名がありません'
            : displayName.length > 100
              ? '氏名が100文字を超えています'
              : seen.has(studentNumberKey(studentNumber))
                ? '同じ学籍番号が前の行にあります'
                : null;
    if (reason) {
      problems.push({ line: i + 1, text: line.trim(), reason });
      return;
    }
    if (names && fields.slice(2).some((f) => f !== '')) extraColumns = true;
    seen.add(studentNumberKey(studentNumber));
    rows.push({ studentNumber, displayName });
  });
  return { rows, problems, extraColumns };
}
