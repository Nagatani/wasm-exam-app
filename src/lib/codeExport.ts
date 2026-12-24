import type { ExamMode, Language } from '../types/exam';
import { LANGUAGE_LABEL } from './language.ts';
import { formatDateTime } from './datetime.ts';

// 自分のコードを保存: a course's code as one Markdown file
// (server/src/lib/studentCodeExport.ts).

export interface CodeExport {
  course: { name: string; term: string | null } | null;
  exams: {
    title: string;
    mode: ExamMode;
    tasks: {
      number: number;
      title: string;
      statement: string | null;
      language: Language | null;
      code: string | null;
      status: string | null;
      submittedAt: string | null;
      note: string | null;
    }[];
  }[];
}

const FENCE_LANGUAGE: Record<Language, string> = { C: 'c', JAVA: 'java', JS: 'js', TS: 'ts', PYTHON: 'python' };

/** `code` in a fence longer than any run of backticks inside it. */
function fenced(code: string, language: string): string {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${code.replace(/\n$/, '')}\n${fence}`;
}

export function codeExportMarkdown(data: CodeExport): string {
  const parts = [`# ${data.course ? data.course.name : '共通の試験・演習'}${data.course?.term ? `（${data.course.term}）` : ''}`];
  for (const exam of data.exams) {
    parts.push(`## ${exam.title}（${exam.mode === 'EXAM' ? '試験' : '演習'}）`);
    for (const t of exam.tasks) {
      parts.push(`### 問題${t.number} ${t.title}`);
      if (t.statement?.trim()) parts.push(t.statement.trim());
      if (t.code !== null && t.language) {
        const facts = [LANGUAGE_LABEL[t.language], t.status, t.submittedAt && `${formatDateTime(t.submittedAt)} 提出`];
        parts.push(facts.filter(Boolean).join(' ・ '), fenced(t.code, FENCE_LANGUAGE[t.language]));
      }
      if (t.note?.trim()) parts.push('自分のメモ：', t.note.trim());
    }
  }
  return `${parts.join('\n\n')}\n`;
}

/** A file name every system accepts. */
export function codeExportFileName(data: CodeExport): string {
  const name = [data.course?.name ?? '共通', data.course?.term].filter(Boolean).join('_');
  return `${name.replace(/[\\/:*?"<>|\s]+/g, '_')}_自分のコード.md`;
}
