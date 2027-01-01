import type { Language } from '../types/exam';

// Rule-based Japanese explanations for the compiler / runtime error messages
// beginners hit most often ("expected ';'", "cannot find symbol",
// "NameError: name 'x' is not defined" ...). Shown under the raw message on
// the student task pages, in exams too: unlike the AI error explanation
// (practice only, opt-in), these are fixed sentences derived from the
// message itself — they say what the message means and where to look, never
// what code to write. The raw message is always still shown.

interface Rule {
  pattern: RegExp;
  hint: (m: RegExpMatchArray) => string;
}

const FULLWIDTH_HINT =
  'コードの中に全角文字（全角の記号・スペースなど）が入っているようです。エディタで波線が付いている文字を半角に直してください。';

const C_RULES: Rule[] = [
  {
    pattern: /expected ';'/,
    hint: () => '「;」（セミコロン）が足りないようです。表示された行か、その1つ前の行の文の終わりを確認してください。',
  },
  {
    pattern: /use of undeclared identifier '([^']+)'/,
    hint: (m) =>
      `「${m[1]}」が宣言されていません。変数名のつづり（大文字・小文字も区別されます）と、使う前に宣言しているかを確認してください。`,
  },
  {
    pattern: /(?:call to undeclared (?:library )?function|implicit declaration of function) '([^']+)'/,
    hint: (m) =>
      `関数「${m[1]}」が見つかりません。関数名のつづりと、必要な #include（printf・scanf なら #include <stdio.h>）があるかを確認してください。`,
  },
  {
    pattern: /undefined symbol: main\b/,
    hint: () => 'main 関数が見つかりません。int main(void) { ... } があるか、つづりを確認してください。',
  },
  {
    pattern: /expected '\}'|extraneous closing brace|expected identifier or '\('/,
    hint: () => '{ と } の数が合っていないようです。開いた括弧と閉じた括弧の対応を確認してください。',
  },
  {
    pattern: /expected '\)'/,
    hint: () => '( と ) の数が合っていないようです。表示された行の括弧の対応を確認してください。',
  },
  {
    pattern: /missing terminating ["'] character/,
    hint: () => '文字列や文字の引用符（" や \'）が閉じられていません。',
  },
  {
    // clang 16 reports a full-width ； after a number as a homoglyph warning +
    // "invalid suffix"; elsewhere as non-ASCII / unexpected characters.
    pattern:
      /non-ASCII characters are not allowed|unexpected character|stray '\\|treating Unicode character <U\+(?:FF[0-9A-F]{2}|3000|201[89CD]|300[12])>|invalid suffix '[\u0080-\uffff]/,
    hint: () => FULLWIDTH_HINT,
  },
  {
    pattern: /format specifies type '([^']+)' but the argument has type '([^']+)'/,
    hint: (m) =>
      `printf / scanf の書式指定（%d・%f など）と、渡している値の型（${m[2]}）が合っていません（書式は ${m[1]} 用）。`,
  },
  {
    pattern: /expected expression/,
    hint: () => '式（値や計算）が書かれるべき場所に何もないか、記号が余分です。表示された位置の前後を確認してください。',
  },
];

const JAVA_RULES: Rule[] = [
  {
    pattern: /';' expected/,
    hint: () => '「;」（セミコロン）が足りないようです。表示された行か、その1つ前の行の文の終わりを確認してください。',
  },
  {
    pattern: /illegal character: '\\u(?:ff[0-9a-f]{2}|3000|201[89cd]|300[12])'/i,
    hint: () => FULLWIDTH_HINT,
  },
  {
    // The line after "cannot find symbol": `  symbol:   class string`.
    pattern: /^\s*symbol:\s+(class|variable|method)\s+([^\s(]+)/,
    hint: (m) =>
      `見つからない名前は「${m[2]}」（${{ class: 'クラス', variable: '変数', method: 'メソッド' }[m[1]]}）です。`,
  },
  {
    pattern: /cannot find symbol/,
    hint: () =>
      '使っている名前（変数・メソッド・クラス）が見つかりません。つづりと大文字・小文字（String と string は別物です）、宣言しているかを確認してください。',
  },
  {
    pattern: /reached end of file while parsing/,
    hint: () => 'ファイルの最後までに } が足りません。開いた { がすべて閉じられているか確認してください。',
  },
  {
    pattern: /class, interface, enum, or record expected/,
    hint: () => '} が多すぎるか、メソッドの外に文が書かれているようです。括弧の対応を確認してください。',
  },
  {
    pattern: /unclosed string literal/,
    hint: () => '文字列の " が閉じられていません。',
  },
  {
    pattern: /incompatible types: possible lossy conversion from (\w+) to (\w+)/,
    hint: (m) => `${m[1]} の値を ${m[2]} の変数に入れようとしています。値の型と変数の型を確認してください。`,
  },
  {
    pattern: /incompatible types: (\w+) cannot be converted to (\w+)/,
    hint: (m) => `${m[1]} の値を ${m[2]} として使おうとしています。値の型と変数の型を確認してください。`,
  },
  {
    pattern: /missing return statement/,
    hint: () => '値を返すメソッドで、return に届かない道筋があります。すべての場合に return があるか確認してください。',
  },
  {
    pattern: /variable (\w+) might not have been initialized/,
    hint: (m) => `変数「${m[1]}」に値を入れる前に使っている可能性があります。宣言のときに初期値を入れるか確認してください。`,
  },
];

const PYTHON_RULES: Rule[] = [
  {
    pattern: /invalid character '.' \(U\+(?:FF[0-9A-F]{2}|3000|201[89CD]|300[12])\)|invalid non-printable character U\+3000/,
    hint: () => FULLWIDTH_HINT,
  },
  {
    pattern: /IndentationError|TabError|unexpected indent|unindent does not match|expected an indented block/,
    hint: () =>
      'インデント（行頭の空白）がずれています。if・for・def などの次の行は同じ幅だけ字下げし、ブロックの中で幅をそろえてください。',
  },
  {
    pattern: /expected ':'/,
    hint: () => 'if・for・while・def などの行の最後に「:」（コロン）が足りないようです。',
  },
  {
    pattern: /'([([{])' was never closed/,
    hint: (m) => `「${m[1]}」が閉じられていません。括弧の対応を確認してください。`,
  },
  {
    pattern: /unterminated string literal|unterminated triple-quoted string/,
    hint: () => '文字列の引用符（" や \'）が閉じられていません。',
  },
  {
    pattern: /NameError: name '([^']+)' is not defined/,
    hint: (m) =>
      `「${m[1]}」が定義されていません。つづり（大文字・小文字も区別されます）と、使う前に値を入れているかを確認してください。文字列なら引用符で囲みます。`,
  },
  {
    pattern: /can only concatenate str \(not "(\w+)"\) to str|unsupported operand type\(s\) for \+: '(?:int|float)' and 'str'|unsupported operand type\(s\) for \+: 'str' and '(?:int|float)'/,
    hint: () =>
      '文字列と数値をそのまま + でつなごうとしています。input() で読んだ値は文字列なので、計算するなら int() などで数値に変えます。',
  },
  {
    pattern: /invalid literal for int\(\) with base 10: '([^']*)'/,
    hint: (m) =>
      `「${m[1]}」を整数に変換できませんでした。1行に複数の値がある場合は split() で分けてから変換します。入力の形式を確認してください。`,
  },
  {
    pattern: /EOFError/,
    hint: () => '入力が足りないのに、さらに input() で読もうとしています。読む回数と入力の行数を確認してください。',
  },
  {
    pattern: /IndexError: list index out of range/,
    hint: () => 'リストの範囲外の位置を使っています。添字は 0 から「長さ−1」までです。',
  },
  {
    pattern: /ZeroDivisionError/,
    hint: () => '0 で割り算をしています。割る数が 0 になる場合を確認してください。',
  },
];

const JS_FILES_HINT =
  'require や import は使えません。ファイルの読み書きは、最初から用意されている fs を使って fs.readFileSync(ファイル名, "utf8") のように書けます。入力は readline() で読みます。';

const JS_RULES: Rule[] = [
  {
    pattern: /require is not a function|Cannot use import statement/,
    hint: () => JS_FILES_HINT,
  },
  {
    pattern: /ENOENT: no such file or directory, \w+ '([^']*)'/,
    hint: (m) => `「${m[1]}」というファイルやフォルダーがありません。名前のつづりと、先に作っているかを確認してください。`,
  },
  {
    pattern: /Invalid or unexpected token/,
    hint: () => `${FULLWIDTH_HINT}（文字列の引用符の閉じ忘れでも出ます。）`,
  },
  {
    pattern: /missing \) after argument list/,
    hint: () => '関数呼び出しの ) が足りないか、引数の区切りの「,」が抜けています。',
  },
  {
    pattern: /Unexpected end of input/,
    hint: () => 'コードの最後までに } や ) が足りません。括弧の対応を確認してください。',
  },
  {
    pattern: /Unexpected token/,
    hint: () => '記号が足りないか余分です。表示された位置の前後の括弧・カンマ・セミコロンを確認してください。',
  },
  {
    pattern: /ReferenceError: (\S+) is not defined/,
    hint: (m) =>
      `「${m[1]}」が定義されていません。つづり（大文字・小文字も区別されます）と、let / const で宣言しているかを確認してください。`,
  },
  {
    pattern: /Cannot read propert(?:y|ies) of (undefined|null)/,
    hint: (m) => `値が ${m[1]} のものから要素や長さを取り出そうとしています。入力の読み方や配列の添字を確認してください。`,
  },
  {
    pattern: /TypeError: (\S+) is not a function/,
    hint: (m) => `「${m[1]}」は関数ではありません。名前のつづりと、呼び出し方を確認してください。`,
  },
];

const RULES: Record<Language, Rule[]> = {
  C: C_RULES,
  JAVA: JAVA_RULES,
  PYTHON: PYTHON_RULES,
  JS: JS_RULES,
  TS: JS_RULES,
};

// Up to `max` distinct hints for an error message, in the order the matching
// lines appear (the first error is usually the one to fix first).
export function explainErrorMessage(language: Language, message: string, max = 3): string[] {
  if (!message) return [];
  const hints: string[] = [];
  for (const line of message.split('\n')) {
    for (const rule of RULES[language]) {
      const m = line.match(rule.pattern);
      if (!m) continue;
      const hint = rule.hint(m);
      if (!hints.includes(hint)) hints.push(hint);
      break; // one rule per line
    }
    if (hints.length >= max) break;
  }
  return hints;
}
