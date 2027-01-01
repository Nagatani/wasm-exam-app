import { withFiles } from '../../shared/taskFiles.js';
import type { Language } from '../types/exam';
import type { JudgeVerdict, StudentTestCase } from '../types/student';
import { statusName } from './status.ts';

// Text a practice-mode student can paste into the course's Q&A channel (LMS
// forum, chat, mail to the TA) when stuck: which task, the language, the last
// result, the error message or the first failing sample, and the code —
// everything a helper needs, so the student doesn't have to describe it.
// Practice only (never offered in an exam). Hidden test cases contribute
// their status only, like everywhere else on the student side.

const LANGUAGE_NAME: Record<Language, string> = {
  C: 'C',
  JAVA: 'Java',
  JS: 'JavaScript',
  TS: 'TypeScript',
  PYTHON: 'Python',
};

export interface QuestionTextInput {
  setTitle: string | null;
  taskNumber: number; // 1-based
  taskTitle: string;
  language: Language;
  code: string;
  testCases: StudentTestCase[];
  verdict: JudgeVerdict | null;
  compileError: string | null;
}

const fence = (text: string) => `\`\`\`\n${text.replace(/\n$/, '')}\n\`\`\``;

export function buildQuestionText(input: QuestionTextInput): string {
  const lines: string[] = [];
  const where = input.setTitle ? `演習「${input.setTitle}」` : '演習';
  lines.push(`【質問】${where} 問題 ${input.taskNumber}: ${input.taskTitle}`);
  lines.push(`言語: ${LANGUAGE_NAME[input.language]}`);

  const { verdict } = input;
  if (!verdict) {
    lines.push('直前の結果: （まだ実行していません）');
  } else if (verdict.overallStatus === 'CE') {
    lines.push(`直前の結果: ${statusName('CE')}`);
    if (input.compileError) {
      lines.push('', 'エラーメッセージ:', fence(input.compileError.trim()));
    }
  } else {
    const passed = verdict.results.filter((r) => r.status === 'AC').length;
    lines.push(
      `直前の結果: ${verdict.overallStatus === 'AC' ? '全テストケース正解（AC）' : statusName(verdict.overallStatus)}（テストケース ${passed} / ${input.testCases.length} 件 通過）`,
    );
    const failedSample = input.testCases.find((tc) => {
      if (!tc.isSample) return false;
      const r = verdict.results.find((x) => x.testCaseId === tc.id);
      return r !== undefined && r.status !== 'AC';
    });
    if (failedSample) {
      const r = verdict.results.find((x) => x.testCaseId === failedSample.id)!;
      lines.push(
        '',
        `通らなかったサンプル（テストケース ${failedSample.order + 1}・${r.status}）:`,
        '入力:',
        fence(withFiles(failedSample.input, failedSample.files)),
        '期待される出力:',
        fence(withFiles(failedSample.expectedOutput ?? '', failedSample.expectedFiles.map(({ name, content = '' }) => ({ name, content })))),
        '自分の出力:',
        fence(withFiles(r.actualOutput, r.files)),
      );
    }
  }

  lines.push('', 'コード:', fence(input.code), '', '困っていること:', '（ここに書いてください）');
  return lines.join('\n') + '\n';
}
