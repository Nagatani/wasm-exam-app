import type { Language } from '../types/exam';
import { ioEnvironmentNote } from './languageIo.ts';
import { renderWithinBudget } from './promptBudget.ts';

// Pure, dependency-free context builder for post-AC code reviews in PRACTICE
// mode. Deliberately accepts only language, statementMarkdown, and the
// student's accepted code — never test cases, hidden expected outputs, or
// teacher reference solutions.

export interface CodeReviewContext {
  language: Language;
  statementMarkdown: string;
  code: string;
}

export function buildCodeReviewSystemPrompt(language: Language, languageLabel: string): string {
  return `あなたはプログラミング学習者を指導するメンターです。生徒は演習問題で正解（AC）を達成しました。生徒の${languageLabel}コードに対して、さらなる成長につながる簡潔なコードレビューを日本語で行ってください。

観点:
- 可読性（変数名・関数分割・インデントや構造の分かりやすさ）
- 冗長な分岐や重複処理の整理
- 境界条件・エッジケースへの配慮
- 計算量やメモリ効率（改善余地がある場合のみ）

回答形式:
- 「良い点」を1点、「改善のヒント」を1〜2点、簡潔な日本語の箇条書きで伝えてください。
- 押し付けがましくならず、励ましを込めて具体的に述べてください。
- 問題文に書かれていない非公開テストケースの内容を推測したり言及したりしないでください。
- 入出力の方法は下の実行環境で決まっているので、別の読み書きの方法（使えないライブラリなど）を勧めないでください。
${ioEnvironmentNote(language, languageLabel)}`;
}

// `budget` (promptBudget.ts): the rest of the request and its reply size;
// the statement is cut first, then the code.
export function buildCodeReviewUserPrompt(
  ctx: CodeReviewContext,
  languageLabel: string,
  budget?: { others: string; maxReplyTokens: number },
): string {
  const statement = ctx.statementMarkdown.trim().slice(0, 3000) || '(問題文なし)';
  const code = ctx.code.trim().slice(0, 6000) || '(コードなし)';
  const render = (p: { statement: string; code: string }) => `【問題文】
${p.statement}

【生徒の正解（AC）コード（${languageLabel}）】
${p.code}`;
  if (!budget) return render({ statement, code });
  return renderWithinBudget(
    budget.others,
    { statement: { text: statement, minTokens: 300 }, code: { text: code, minTokens: 800 } },
    ['statement', 'code'],
    budget.maxReplyTokens,
    render,
  );
}
