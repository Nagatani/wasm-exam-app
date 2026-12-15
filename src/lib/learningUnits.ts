import type { ComparisonMode, Language } from '../types/exam.ts';
import { LANGUAGE_TEMPLATE } from './language.ts';
import { SCAFFOLD_TODO_MARK } from '../../shared/scaffold.js';

// ねらいから問題枠を作る: the 単元 a teacher picks from, each with example
// ねらい (wording a teacher can take or edit), and the placeholder task a
// ねらい becomes. Language-neutral on purpose: a task's language is the
// exam's default language.

export interface LearningUnit {
  id: string;
  name: string;
  // Example ねらい ("…できる"), shown as suggestions.
  objectives: readonly string[];
  // How a task of this unit usually compares outputs.
  comparisonMode: ComparisonMode;
}

export const LEARNING_UNITS: readonly LearningUnit[] = [
  {
    id: 'io',
    name: '入出力',
    objectives: [
      '標準入力から整数や文字列を読み取り、指定された形式で出力できる',
      '1行に並んだ複数の値や、複数行の入力を正しく読み取れる',
    ],
    comparisonMode: 'EXACT',
  },
  {
    id: 'arithmetic',
    name: '変数と演算',
    objectives: [
      '四則演算と剰余を使って計算できる',
      '整数どうしの割り算と実数の割り算の違いを理解して使い分けられる',
    ],
    comparisonMode: 'EXACT',
  },
  {
    id: 'branch',
    name: '条件分岐',
    objectives: [
      'if 文で条件に応じて処理を分けられる',
      '複数の条件を論理演算子で組み合わせられる',
      '境界の値（等号を含むかどうか）を意識して条件を書ける',
    ],
    comparisonMode: 'EXACT',
  },
  {
    id: 'loop',
    name: '繰り返し',
    objectives: [
      'for 文で決まった回数の処理を繰り返せる',
      'while 文で条件を満たすまで繰り返せる',
      '繰り返しの中で値を足し合わせたり、数え上げたりできる',
    ],
    comparisonMode: 'EXACT',
  },
  {
    id: 'nested-loop',
    name: '二重ループ',
    objectives: ['二重ループで表や図形を出力できる', '2つの値のすべての組み合わせを調べられる'],
    comparisonMode: 'TRIM_TRAILING_WS',
  },
  {
    id: 'array',
    name: '配列',
    objectives: [
      '配列に値を読み込み、走査して集計できる',
      '最大値・最小値とその位置を求められる',
      '条件に合う要素を数えたり取り出したりできる',
    ],
    comparisonMode: 'EXACT',
  },
  {
    id: 'string',
    name: '文字列',
    objectives: [
      '文字列を1文字ずつ調べられる',
      '文字の種類を判定し、変換できる',
      '文字列を比較・連結できる',
    ],
    comparisonMode: 'EXACT',
  },
  {
    id: 'function',
    name: '関数',
    objectives: [
      '処理を関数に分け、引数と戻り値を使える',
      '同じ処理を関数にまとめて繰り返し使える',
    ],
    comparisonMode: 'EXACT',
  },
  {
    id: 'recursion',
    name: '再帰',
    objectives: [
      '問題を小さな同じ形の問題に分けて、再帰関数で解ける',
      '再帰の終了条件を正しく書ける',
    ],
    comparisonMode: 'EXACT',
  },
  {
    id: 'search-sort',
    name: '探索と整列',
    objectives: [
      '線形探索で目的の値を見つけられる',
      '値を並べ替えて出力できる',
      '整列済みの配列に二分探索を使える',
    ],
    comparisonMode: 'EXACT',
  },
  {
    id: 'float',
    name: '実数の計算',
    objectives: ['実数の計算結果を、誤差を意識して出力できる'],
    comparisonMode: 'FLOAT',
  },
];

export function findLearningUnit(name: string): LearningUnit | undefined {
  return LEARNING_UNITS.find((u) => u.name === name);
}

// The statement of a placeholder task: the usual sections, with
// SCAFFOLD_TODO_MARK wherever the teacher still has to write (the publish
// check warns while one remains). The ねらい itself is not in the statement
// (students never see ねらい); the task editor shows it beside the form.
export function scaffoldStatement(): string {
  return `## 【問題】
${SCAFFOLD_TODO_MARK}問題の内容を書いてください。

## 【入力形式】
標準入力から以下の形式で与えられます。

\`\`\`
${SCAFFOLD_TODO_MARK}
\`\`\`

## 【出力形式】
${SCAFFOLD_TODO_MARK}

## 【制約】
- ${SCAFFOLD_TODO_MARK}
`;
}

export interface ScaffoldPlanItem {
  unit: string;
  description: string;
  taskCount: number;
  pointsPerTask: number;
}

export interface ScaffoldTask {
  title: string;
  statementMarkdown: string;
  starterCode: string;
  points: number;
  comparisonMode: ComparisonMode;
  tags: string[];
}

// The placeholder tasks of one ねらい: titled "<単元> <n>" (n counts per
// 単元 across the whole plan, so two ねらい of one 単元 don't repeat titles),
// starter = the language's empty template, tagged with the 単元.
export function scaffoldTasks(
  plan: readonly ScaffoldPlanItem[],
  language: Language,
): { unit: string; description: string; tasks: ScaffoldTask[] }[] {
  const perUnit = new Map<string, number>();
  return plan.map((item) => {
    const unit = item.unit.trim();
    const label = unit || 'ねらい';
    const comparisonMode = findLearningUnit(unit)?.comparisonMode ?? 'EXACT';
    const tasks = Array.from({ length: item.taskCount }, () => {
      const n = (perUnit.get(label) ?? 0) + 1;
      perUnit.set(label, n);
      return {
        title: `${label} ${n}`,
        statementMarkdown: scaffoldStatement(),
        starterCode: LANGUAGE_TEMPLATE[language],
        points: item.pointsPerTask,
        comparisonMode,
        tags: unit ? [unit] : [],
      };
    });
    return { unit, description: item.description.trim(), tasks };
  });
}

// "ねらい2（条件分岐）" — how a task list names an objective.
export function objectiveLabel(index: number, unit: string): string {
  return unit ? `ねらい${index + 1}（${unit}）` : `ねらい${index + 1}`;
}
