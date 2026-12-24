import type { Language } from '../types/exam';

// 似ている提出: compares the students' codes on one task pairwise, in the
// teacher's browser. Comments, spaces, names, numbers and strings don't count,
// so renaming everything doesn't hide a copy; neither does code that comes
// from the starter or that most of the class wrote anyway. The result says
// where to look, never that someone copied.

export interface SubmittedCode {
  studentId: string;
  studentNumber: string;
  displayName: string;
  code: string;
}

export interface SimilarPair {
  a: SubmittedCode;
  b: SubmittedCode;
  /** 0–1: shared share of what is particular to the two. */
  similarity: number;
  /** The same text apart from spaces and line breaks. */
  identical: boolean;
}

// Tokens in a row that are compared as one piece.
const PIECE_TOKENS = 6;
// With fewer pieces of its own, a correct short answer looks like any other.
export const MIN_PIECES = 12;
export const MIN_SIMILARITY = 0.7;
// From this many submissions on, what more than half of them share is ignored.
const COMMON_FROM = 10;

const KEYWORDS: Record<Language, string> = {
  C: 'auto break case char const continue default do double else enum extern float for goto if int long register return short signed sizeof static struct switch typedef union unsigned void while',
  JAVA: 'abstract boolean break byte case catch char class continue default do double else enum extends final finally float for if implements import instanceof int interface long new package private protected public record return short static super switch this throw throws try var void while yield',
  JS: 'async await break case catch class const continue default delete do else extends finally for function if in instanceof let new of return static super switch this throw try typeof var void while yield',
  TS: 'as async await boolean break case catch class const continue default delete do else enum extends finally for function if implements in instanceof interface let new number of private public return static string super switch this throw try type typeof var void while yield',
  PYTHON: 'and as assert break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield',
};

/** The code as a list of kinds: keywords and symbols as they are, the rest by what it is. */
export function normalizedTokens(code: string, language: Language): string[] {
  const keywords = new Set(KEYWORDS[language].split(' '));
  const comment = language === 'PYTHON' ? '#[^\\n]*' : '//[^\\n]*|/\\*[\\s\\S]*?(?:\\*/|$)';
  const string =
    language === 'PYTHON'
      ? `"""[\\s\\S]*?(?:"""|$)|'''[\\s\\S]*?(?:'''|$)|"(?:\\\\.|[^"\\\\\\n])*"?|'(?:\\\\.|[^'\\\\\\n])*'?`
      : `"(?:\\\\.|[^"\\\\\\n])*"?|'(?:\\\\.|[^'\\\\\\n])*'?|\`(?:\\\\.|[^\`\\\\])*\`?`;
  const pattern = new RegExp(`(${comment})|(${string})|([\\p{L}_$][\\p{L}\\p{N}_$]*)|(\\d[\\w.]*)|([^\\s])`, 'gu');
  const tokens: string[] = [];
  for (const [text, isComment, isString, word, number] of code.matchAll(pattern)) {
    if (isComment !== undefined) continue;
    if (isString !== undefined) tokens.push('"');
    else if (word !== undefined) tokens.push(keywords.has(word) ? word : 'n');
    else if (number !== undefined) tokens.push('0');
    else tokens.push(text);
  }
  return tokens;
}

function pieces(code: string, language: Language): Set<string> {
  const tokens = normalizedTokens(code, language);
  const out = new Set<string>();
  for (let i = 0; i + PIECE_TOKENS <= tokens.length; i += 1) out.add(tokens.slice(i, i + PIECE_TOKENS).join(' '));
  return out;
}

const bare = (code: string) => code.replace(/\s+/g, '');

export function similarPairs(
  submissions: readonly SubmittedCode[],
  starterCode: string,
  language: Language,
): { pairs: SimilarPair[]; tooShort: number } {
  const starter = pieces(starterCode, language);
  const all = submissions.map((s) => ({ s, own: pieces(s.code, language), bare: bare(s.code) }));
  const seenIn = new Map<string, number>();
  for (const { own } of all) for (const p of own) seenIn.set(p, (seenIn.get(p) ?? 0) + 1);
  const common = all.length >= COMMON_FROM ? all.length / 2 : Infinity;
  for (const { own } of all) for (const p of own) if (starter.has(p) || seenIn.get(p)! > common) own.delete(p);

  const comparable = all.filter(({ own }) => own.size >= MIN_PIECES);
  const pairs: SimilarPair[] = [];
  comparable.forEach((x, i) => {
    for (const y of comparable.slice(i + 1)) {
      let shared = 0;
      for (const p of x.own) if (y.own.has(p)) shared += 1;
      const similarity = (2 * shared) / (x.own.size + y.own.size);
      if (similarity >= MIN_SIMILARITY) pairs.push({ a: x.s, b: y.s, similarity, identical: x.bare === y.bare });
    }
  });
  pairs.sort((p, q) => Number(q.identical) - Number(p.identical) || q.similarity - p.similarity);
  return { pairs, tooShort: all.length - comparable.length };
}
