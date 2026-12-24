import type { Language, SubmissionOverallStatus } from '../types/exam';
import { estimateTokens, promptBudget, renderWithinBudget, truncateToTokens } from './promptBudget.ts';

// Pure, dependency-free context builder for teacher-facing in-browser
// misconception summaries (L4). Strictly anonymized: never accepts or outputs
// studentNumber, displayName, studentId, or any other PII.

export type NonAcStatus = Exclude<SubmissionOverallStatus, 'AC'>;

const NON_AC_STATUSES = new Set<string>(['WA', 'CE', 'TLE', 'MLE']);
const VALID_LANGUAGES = new Set<string>(['C', 'JAVA', 'JS', 'TS', 'PYTHON']);

const MAX_SAMPLE_CODE_CHARS = 800;
const MAX_CLUSTERS = 8;
// The statement's share of the prompt: past this it is cut (the patterns
// matter more than a long story); below it when the patterns need the room.
const MAX_STATEMENT_TOKENS = 600;
const MIN_STATEMENT_TOKENS = 150;

export interface AnonymizedStatusCounts {
  AC: number;
  WA: number;
  CE: number;
  TLE: number;
  MLE: number;
  unsubmitted: number;
}

export interface AnonymizedFailureSample {
  status: NonAcStatus;
  language?: Language;
  code?: string;
  failingTestHints?: string[];
}

export interface ClusteredFailureSample {
  status: NonAcStatus;
  count: number;
  code: string;
  failingTestHints: string[];
}

export interface MisconceptionContextInput {
  taskTitle: string;
  // What the students were asked: without it the model can only guess what
  // a wrong answer got wrong. Written by the teacher, so no student PII.
  statementMarkdown?: string;
  language?: Language;
  totalStudents: number;
  statusCounts: AnonymizedStatusCounts;
  samples: AnonymizedFailureSample[];
}

// The spellings of an identifier a student might write in code or a comment:
// the whole value, the name without spaces (山田太郎), and each part of a
// spaced name (山田 / 太郎) — e.g. a header comment "// 作成者: 山田".
function identifierVariants(token: string): string[] {
  const trimmed = token.trim();
  const parts = trimmed.split(/[\s　]+/).filter(Boolean);
  const variants = new Set([trimmed, parts.join(''), ...(parts.length > 1 ? parts : [])]);
  return [...variants];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A pattern for one variant, case-insensitive (S001 = s001). ASCII words are
// matched as whole words and only from 3 characters, so a short part like
// "Li" can't mangle `list`; other scripts (no word boundaries) from 2.
function variantPattern(variant: string): RegExp | null {
  const ascii = /^[ -~]+$/.test(variant);
  if (variant.length < (ascii ? 3 : 2)) return null;
  const body = escapeRegExp(variant).replace(/\s+/g, '[\\s\\u3000]+');
  return new RegExp(ascii ? `(?<![A-Za-z0-9_])${body}(?![A-Za-z0-9_])` : body, 'giu');
}

function redactIdentifiers(text: string, redactStrings?: readonly string[]): string {
  if (!redactStrings || redactStrings.length === 0) return text;
  const variants = [...new Set(redactStrings.flatMap(identifierVariants))]
    // Longest first, so "山田太郎" goes before "山田".
    .sort((a, b) => b.length - a.length);
  let result = text;
  for (const variant of variants) {
    const pattern = variantPattern(variant);
    if (pattern) result = result.replace(pattern, '[匿名]');
  }
  return result;
}

/**
 * Extracts strictly anonymized fields from an arbitrary submission-like object,
 * discarding `studentId`, `studentNumber`, `displayName`, and any other PII.
 * Returns `null` if the record is AC or not a valid non-AC failure status.
 */
export function sanitizeSubmissionForMisconception(
  raw: Record<string, unknown>,
  redactStrings?: readonly string[],
): AnonymizedFailureSample | null {
  const status = raw.status ?? raw.overallStatus;
  if (typeof status !== 'string' || !NON_AC_STATUSES.has(status)) {
    return null;
  }

  const language =
    typeof raw.language === 'string' && VALID_LANGUAGES.has(raw.language)
      ? (raw.language as Language)
      : undefined;

  let code: string | undefined;
  if (typeof raw.code === 'string' && raw.code.trim().length > 0) {
    code = redactIdentifiers(raw.code.trim(), redactStrings).slice(0, MAX_SAMPLE_CODE_CHARS);
  }

  let failingTestHints: string[] | undefined;
  if (Array.isArray(raw.failingTestHints)) {
    const uniqueHints = [
      ...new Set(
        raw.failingTestHints
          .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
          .map((h) => redactIdentifiers(h.trim(), redactStrings).slice(0, 120)),
      ),
    ].slice(0, 5);
    if (uniqueHints.length > 0) {
      failingTestHints = uniqueHints;
    }
  }

  return {
    status: status as NonAcStatus,
    ...(language ? { language } : {}),
    ...(code ? { code } : {}),
    ...(failingTestHints ? { failingTestHints } : {}),
  };
}

/**
 * Deduplicates and clusters anonymized failure samples by status and
 * whitespace-normalized code so common misconception patterns surface first
 * within a compact token budget.
 */
export function clusterAnonymizedSamples(
  samples: readonly AnonymizedFailureSample[],
  maxClusters = MAX_CLUSTERS,
  maxCodeChars = MAX_SAMPLE_CODE_CHARS,
): ClusteredFailureSample[] {
  const clusters = new Map<
    string,
    { status: NonAcStatus; count: number; code: string; hints: Set<string> }
  >();

  for (const sample of samples) {
    if (!NON_AC_STATUSES.has(sample.status)) continue;
    const trimmedCode = (sample.code ?? '').trim().slice(0, maxCodeChars);
    const normalizedCode = trimmedCode.replace(/\s+/g, ' ');
    const key = `${sample.status}::${normalizedCode}`;

    const existing = clusters.get(key);
    if (existing) {
      existing.count += 1;
      for (const h of sample.failingTestHints ?? []) {
        if (h.trim()) existing.hints.add(h.trim());
      }
    } else {
      const hints = new Set<string>();
      for (const h of sample.failingTestHints ?? []) {
        if (h.trim()) hints.add(h.trim());
      }
      clusters.set(key, {
        status: sample.status,
        count: 1,
        code: trimmedCode,
        hints,
      });
    }
  }

  return [...clusters.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, Math.max(1, maxClusters))
    .map((c) => ({
      status: c.status,
      count: c.count,
      code: c.code,
      failingTestHints: [...c.hints].slice(0, 5),
    }));
}

export function buildMisconceptionSystemPrompt(): string {
  return `あなたはプログラミング授業の教員を支援する分析アシスタントです。クラス全体の匿名化された集計データおよび非AC（誤答・コンパイルエラー等）のコードサンプルをもとに、生徒がつまずいている傾向を日本語で簡潔に要約してください。

ルール:
- 入力データはすべて匿名化されています。個人を特定する表現や推測は一切書かないでください。
- 以下の2セクション構成で、簡潔な箇条書きで出力してください:
  1. よくあるつまずき・誤答パターン（上位3〜5件、発生傾向と原因）
  2. 次回講義での補足・解説ポイント（2〜3点、具体的な指導の着眼点）
- 誤答パターンは、問題文が求めていることと比べて、どこが食い違っているかを述べてください。
- 非ACのサンプルが少ない、またはコードサンプルが無い場合は、集計結果から分かる範囲だけを誠実に述べてください。`;
}

// `budget` (promptBudget.ts): the rest of the request and its reply size.
// Fewer patterns are listed until the prompt fits (the rarest go first); a
// single pattern left over the budget has its code cut.
export function buildMisconceptionUserPrompt(
  input: MisconceptionContextInput,
  languageLabel?: string,
  budget?: { others: string; maxReplyTokens: number },
): string {
  const { statusCounts } = input;
  const submitted =
    statusCounts.AC +
    statusCounts.WA +
    statusCounts.CE +
    statusCounts.TLE +
    statusCounts.MLE;
  const nonAc = statusCounts.WA + statusCounts.CE + statusCounts.TLE + statusCounts.MLE;

  const header = (statement: string): string[] => [
    `【設問】${input.taskTitle || '(無題)'}`,
    ...(languageLabel ? [`【言語】${languageLabel}`] : []),
    ...(statement.trim() ? ['【問題文】', statement.trim()] : []),
    `【集計（匿名）】対象人数: ${input.totalStudents}名 / 提出: ${submitted}名 / 未提出: ${statusCounts.unsubmitted}名`,
    `内訳: AC=${statusCounts.AC}名, WA=${statusCounts.WA}名, CE=${statusCounts.CE}名, TLE=${statusCounts.TLE}名, MLE=${statusCounts.MLE}名（非AC合計: ${nonAc}名）`,
  ];

  const render = (statement: string, clustered: ClusteredFailureSample[], omitted: number): string => {
    const lines = header(statement);
    if (clustered.length > 0) {
      lines.push('', '【匿名化された非ACコードサンプル（クラスタ集計）】');
      clustered.forEach((cluster, index) => {
        lines.push(`\n--- パターン${index + 1}（${cluster.status} / ${cluster.count}件） ---`);
        if (cluster.failingTestHints.length > 0) {
          lines.push(`失敗傾向メモ: ${cluster.failingTestHints.join(' / ')}`);
        }
        lines.push(cluster.code || '(コードなし)');
      });
      if (omitted > 0) lines.push('', `（ほかに件数の少ないパターンが${omitted}個あります。長さの都合で省略）`);
    } else {
      lines.push('', '【匿名化された非ACコードサンプル】なし');
    }
    return lines.join('\n');
  };

  const clustered = clusterAnonymizedSamples(input.samples);
  const statement = truncateToTokens(input.statementMarkdown ?? '', MAX_STATEMENT_TOKENS);
  if (!budget) return render(statement, clustered, 0);
  const room = promptBudget(budget.maxReplyTokens) - estimateTokens(budget.others);
  // Drop the rarest patterns first (keeping at least one), then cut the
  // statement to its minimum and the one pattern's code.
  for (let n = clustered.length; n > 1; n--) {
    const text = render(statement, clustered.slice(0, n), clustered.length - n);
    if (estimateTokens(text) <= room) return text;
  }
  const top = clustered.slice(0, 1);
  return renderWithinBudget(
    budget.others,
    {
      statement: { text: statement, minTokens: MIN_STATEMENT_TOKENS },
      code: { text: top[0]?.code ?? '', minTokens: 100 },
    },
    ['statement', 'code'],
    budget.maxReplyTokens,
    (p) =>
      render(
        p.statement,
        top.map((c) => ({ ...c, code: p.code })),
        Math.max(0, clustered.length - 1),
      ),
  );
}

/** Up to `max` of `items`, taken from each kind in turn — not all of the commonest, or of the first students. */
export function pickBalanced<T>(items: readonly T[], kindOf: (item: T) => string, max: number): T[] {
  const byKind = new Map<string, T[]>();
  for (const item of items) {
    const kind = kindOf(item);
    byKind.set(kind, [...(byKind.get(kind) ?? []), item]);
  }
  const kinds = [...byKind.values()];
  const picked: T[] = [];
  for (let i = 0; picked.length < max && kinds.some((k) => i < k.length); i++) {
    for (const kind of kinds) if (i < kind.length && picked.length < max) picked.push(kind[i]!);
  }
  return picked;
}
