// The code editor's simple input completion (入力補完) for C, Java and
// Python: each language's keywords, its basic functions and classes, and the
// names already in the code. Deliberately a fixed list, not a language
// server — enough for the short stdin/stdout programs of this course, and
// nothing to download. JS/TS use Monaco's built-in TypeScript service
// instead (src/runner/monacoCompletions.ts).
//
// Pure: the Monaco side (monacoCompletions.ts) passes the line up to the
// cursor and the whole text, and maps the result to Monaco's items. Whether
// completion is offered at all is the exam's setting (exams.editorCompletion).

export type CompletionKind =
  | 'keyword'
  | 'function'
  | 'method'
  | 'class'
  | 'module'
  | 'constant'
  | 'property'
  | 'word';

export interface CompletionEntry {
  label: string;
  kind: CompletionKind;
  // A short Japanese description shown beside the label.
  detail?: string;
}

export type CatalogLanguage = 'c' | 'java' | 'python';

export interface CompletionResult {
  entries: CompletionEntry[];
  // How many characters before the cursor the chosen entry replaces.
  replaceLength: number;
}

type Members = Record<string, CompletionEntry[]>;

interface LanguageCatalog {
  // Offered where a new name starts.
  topLevel: CompletionEntry[];
  // Offered after `<qualifier>.` (a known class / module / object).
  members: Members;
  // Offered after `<anything else>.` (a variable whose type we don't know).
  genericMembers: CompletionEntry[];
}

const kw = (...words: string[]): CompletionEntry[] => words.map((label) => ({ label, kind: 'keyword' }));
const fns = (kind: CompletionKind, list: [string, string][]): CompletionEntry[] =>
  list.map(([label, detail]) => ({ label, kind, detail }));

// ---------------------------------------------------------------------------
// C
// ---------------------------------------------------------------------------

const C_HEADERS = ['stdio.h', 'stdlib.h', 'string.h', 'math.h', 'ctype.h', 'stdbool.h', 'limits.h'];

const C_CATALOG: LanguageCatalog = {
  topLevel: [
    ...kw(
      'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum',
      'extern', 'float', 'for', 'goto', 'if', 'int', 'long', 'register', 'return', 'short', 'signed',
      'sizeof', 'static', 'struct', 'switch', 'typedef', 'union', 'unsigned', 'void', 'volatile', 'while',
      'bool', 'true', 'false',
    ),
    ...fns('function', [
      ['printf', '書式を指定して出力（stdio.h）'],
      ['scanf', '書式を指定して入力（stdio.h）'],
      ['puts', '文字列を1行出力（stdio.h）'],
      ['putchar', '1文字出力（stdio.h）'],
      ['getchar', '1文字入力（stdio.h）'],
      ['fgets', '1行入力（stdio.h）'],
      ['sprintf', '書式を指定して文字列に書く（stdio.h）'],
      ['sscanf', '文字列から書式を指定して読む（stdio.h）'],
      ['strlen', '文字列の長さ（string.h）'],
      ['strcmp', '文字列の比較（string.h）'],
      ['strncmp', '先頭 n 文字の比較（string.h）'],
      ['strcpy', '文字列のコピー（string.h）'],
      ['strncpy', '先頭 n 文字のコピー（string.h）'],
      ['strcat', '文字列の連結（string.h）'],
      ['strchr', '文字を探す（string.h）'],
      ['strstr', '文字列を探す（string.h）'],
      ['memset', 'メモリを値で埋める（string.h）'],
      ['memcpy', 'メモリのコピー（string.h）'],
      ['malloc', 'メモリの確保（stdlib.h）'],
      ['calloc', '0 で初期化したメモリの確保（stdlib.h）'],
      ['free', 'メモリの解放（stdlib.h）'],
      ['abs', '整数の絶対値（stdlib.h）'],
      ['atoi', '文字列を整数に（stdlib.h）'],
      ['atof', '文字列を小数に（stdlib.h）'],
      ['qsort', '並べ替え（stdlib.h）'],
      ['exit', 'プログラムを終了（stdlib.h）'],
      ['sqrt', '平方根（math.h）'],
      ['pow', 'べき乗（math.h）'],
      ['fabs', '小数の絶対値（math.h）'],
      ['floor', '切り捨て（math.h）'],
      ['ceil', '切り上げ（math.h）'],
      ['round', '四捨五入（math.h）'],
      ['isdigit', '数字か（ctype.h）'],
      ['isalpha', '英字か（ctype.h）'],
      ['isspace', '空白か（ctype.h）'],
      ['isupper', '大文字か（ctype.h）'],
      ['islower', '小文字か（ctype.h）'],
      ['toupper', '大文字に（ctype.h）'],
      ['tolower', '小文字に（ctype.h）'],
    ]),
    ...fns('constant', [
      ['NULL', 'ヌルポインタ'],
      ['EOF', '入力の終わり（stdio.h）'],
      ['stdin', '標準入力（stdio.h）'],
      ['INT_MAX', 'int の最大値（limits.h）'],
      ['INT_MIN', 'int の最小値（limits.h）'],
    ]),
  ],
  members: {},
  genericMembers: [],
};

// ---------------------------------------------------------------------------
// Java
// ---------------------------------------------------------------------------

const JAVA_GENERIC_MEMBERS = fns('method', [
  ['length', '文字列・配列の長さ'],
  ['charAt', 'i 番目の文字（String）'],
  ['equals', '内容が等しいか'],
  ['compareTo', '大小の比較'],
  ['substring', '部分文字列（String）'],
  ['indexOf', '位置を探す'],
  ['contains', '含むか'],
  ['startsWith', 'で始まるか（String）'],
  ['endsWith', 'で終わるか（String）'],
  ['split', '区切って配列に（String）'],
  ['trim', '前後の空白を除く（String）'],
  ['strip', '前後の空白を除く（String）'],
  ['replace', '置き換え（String）'],
  ['toUpperCase', '大文字に（String）'],
  ['toLowerCase', '小文字に（String）'],
  ['toCharArray', '文字の配列に（String）'],
  ['isEmpty', '空か'],
  ['size', '要素数（List・Map）'],
  ['add', '追加（List）'],
  ['get', '取り出し（List・Map）'],
  ['set', '置き換え（List）'],
  ['remove', '削除（List・Map）'],
  ['put', '登録（Map）'],
  ['containsKey', 'キーがあるか（Map）'],
  ['getOrDefault', 'なければ既定値（Map）'],
  ['nextInt', '整数を1つ読む（Scanner）'],
  ['nextLong', '整数を1つ読む（Scanner）'],
  ['nextDouble', '小数を1つ読む（Scanner）'],
  ['next', '単語を1つ読む（Scanner）'],
  ['nextLine', '1行読む（Scanner）'],
  ['hasNext', 'まだ入力があるか（Scanner）'],
  ['hasNextInt', '次が整数か（Scanner）'],
  ['append', '末尾に追加（StringBuilder）'],
  ['reverse', '反転（StringBuilder）'],
  ['toString', '文字列に'],
]);

const JAVA_CATALOG: LanguageCatalog = {
  topLevel: [
    ...kw(
      'abstract', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'continue', 'default', 'do',
      'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'if', 'implements', 'import',
      'instanceof', 'int', 'interface', 'long', 'new', 'null', 'private', 'protected', 'public', 'record',
      'return', 'short', 'static', 'super', 'switch', 'this', 'throw', 'throws', 'true', 'false', 'try', 'var',
      'void', 'while',
    ),
    ...fns('function', [
      ['IO.println', '1行出力（改行あり）'],
      ['IO.print', '出力（改行なし）'],
      ['IO.readln', '1行入力'],
      ['System.out.println', '1行出力（改行あり）'],
      ['System.out.print', '出力（改行なし）'],
      ['System.out.printf', '書式を指定して出力'],
      ['Integer.parseInt', '文字列を int に'],
      ['Long.parseLong', '文字列を long に'],
      ['Double.parseDouble', '文字列を double に'],
      ['String.valueOf', '値を文字列に'],
      ['Math.max', '大きい方'],
      ['Math.min', '小さい方'],
      ['Math.abs', '絶対値'],
    ]),
    ...fns('class', [
      ['IO', 'コンソールの入出力'],
      ['System', 'System.in / System.out'],
      ['Math', '数学関数'],
      ['Integer', 'int の関数・定数'],
      ['Long', 'long の関数・定数'],
      ['Double', 'double の関数'],
      ['String', '文字列'],
      ['StringBuilder', '組み立てる文字列'],
      ['Character', '文字の判定・変換'],
      ['Scanner', '入力の読み取り（java.util）'],
      ['Arrays', '配列の操作（java.util）'],
      ['ArrayList', '可変長のリスト（java.util）'],
      ['List', 'リスト（java.util）'],
      ['HashMap', 'ハッシュマップ（java.util）'],
      ['Map', 'マップ（java.util）'],
    ]),
  ],
  members: {
    IO: fns('method', [
      ['println', '1行出力（改行あり）'],
      ['print', '出力（改行なし）'],
      ['readln', '1行入力'],
    ]),
    System: fns('property', [
      ['out', '標準出力'],
      ['in', '標準入力'],
    ]),
    'System.out': fns('method', [
      ['println', '1行出力（改行あり）'],
      ['print', '出力（改行なし）'],
      ['printf', '書式を指定して出力'],
    ]),
    Math: [
      ...fns('method', [
        ['max', '大きい方'],
        ['min', '小さい方'],
        ['abs', '絶対値'],
        ['sqrt', '平方根'],
        ['pow', 'べき乗'],
        ['floor', '切り捨て'],
        ['ceil', '切り上げ'],
        ['round', '四捨五入'],
        ['floorDiv', '切り捨ての割り算'],
        ['floorMod', '負にならない余り'],
      ]),
      ...fns('constant', [['PI', '円周率']]),
    ],
    Integer: [
      ...fns('method', [
        ['parseInt', '文字列を int に'],
        ['valueOf', 'int に'],
        ['toString', '文字列に'],
        ['toBinaryString', '2進数の文字列に'],
      ]),
      ...fns('constant', [
        ['MAX_VALUE', 'int の最大値'],
        ['MIN_VALUE', 'int の最小値'],
      ]),
    ],
    Long: [
      ...fns('method', [['parseLong', '文字列を long に']]),
      ...fns('constant', [
        ['MAX_VALUE', 'long の最大値'],
        ['MIN_VALUE', 'long の最小値'],
      ]),
    ],
    Double: fns('method', [['parseDouble', '文字列を double に']]),
    String: fns('method', [
      ['valueOf', '値を文字列に'],
      ['format', '書式を指定して文字列に'],
      ['join', '区切り文字でつなぐ'],
    ]),
    Character: fns('method', [
      ['isDigit', '数字か'],
      ['isLetter', '英字か'],
      ['isUpperCase', '大文字か'],
      ['isLowerCase', '小文字か'],
      ['toUpperCase', '大文字に'],
      ['toLowerCase', '小文字に'],
    ]),
    Arrays: fns('method', [
      ['sort', '並べ替え'],
      ['toString', '配列を文字列に'],
      ['fill', '値で埋める'],
      ['asList', 'リストに'],
      ['stream', 'ストリームに'],
    ]),
  },
  genericMembers: JAVA_GENERIC_MEMBERS,
};

// ---------------------------------------------------------------------------
// Python
// ---------------------------------------------------------------------------

const PY_MODULES = ['math', 'sys', 'random', 'itertools', 'collections', 'functools'];

const PYTHON_CATALOG: LanguageCatalog = {
  topLevel: [
    ...kw(
      'and', 'as', 'assert', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'False',
      'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'None', 'nonlocal', 'not',
      'or', 'pass', 'raise', 'return', 'True', 'try', 'while', 'with', 'yield',
    ),
    ...fns('function', [
      ['print', '出力'],
      ['input', '1行入力'],
      ['int', '整数に'],
      ['float', '小数に'],
      ['str', '文字列に'],
      ['bool', '真偽値に'],
      ['len', '長さ・要素数'],
      ['range', '連続した整数'],
      ['list', 'リストに'],
      ['dict', '辞書'],
      ['set', '集合'],
      ['tuple', 'タプルに'],
      ['sorted', '並べ替えた新しいリスト'],
      ['reversed', '逆順'],
      ['sum', '合計'],
      ['max', '最大'],
      ['min', '最小'],
      ['abs', '絶対値'],
      ['round', '丸め'],
      ['enumerate', '番号付きで繰り返す'],
      ['zip', 'まとめて繰り返す'],
      ['map', 'それぞれに関数を適用'],
      ['filter', '条件に合うものだけ'],
      ['any', 'どれかが真か'],
      ['all', 'すべて真か'],
      ['ord', '文字を文字コードに'],
      ['chr', '文字コードを文字に'],
      ['divmod', '商と余り'],
      ['pow', 'べき乗'],
      ['isinstance', '型の判定'],
    ]),
  ],
  members: {
    math: [
      ...fns('function', [
        ['sqrt', '平方根'],
        ['floor', '切り捨て'],
        ['ceil', '切り上げ'],
        ['gcd', '最大公約数'],
        ['factorial', '階乗'],
        ['pow', 'べき乗'],
        ['fabs', '絶対値'],
        ['log', '対数'],
        ['isclose', 'ほぼ等しいか'],
      ]),
      ...fns('constant', [
        ['pi', '円周率'],
        ['inf', '無限大'],
      ]),
    ],
    sys: [
      ...fns('property', [
        ['stdin', '標準入力'],
        ['stdout', '標準出力'],
      ]),
      ...fns('function', [
        ['exit', 'プログラムを終了'],
        ['setrecursionlimit', '再帰の深さの上限'],
      ]),
    ],
    'sys.stdin': fns('method', [
      ['readline', '1行読む（改行つき）'],
      ['read', '残りをすべて読む'],
      ['readlines', '残りを行のリストで読む'],
    ]),
    random: fns('function', [
      ['randint', '範囲内の整数'],
      ['random', '0 以上 1 未満の小数'],
      ['choice', '1つ選ぶ'],
      ['shuffle', '混ぜる'],
    ]),
  },
  genericMembers: fns('method', [
    ['split', '区切ってリストに（str）'],
    ['strip', '前後の空白を除く（str）'],
    ['rstrip', '末尾の空白を除く（str）'],
    ['lstrip', '先頭の空白を除く（str）'],
    ['join', 'つなげる（str）'],
    ['replace', '置き換え（str）'],
    ['upper', '大文字に（str）'],
    ['lower', '小文字に（str）'],
    ['startswith', 'で始まるか（str）'],
    ['endswith', 'で終わるか（str）'],
    ['find', '位置を探す（str）'],
    ['format', '書式を埋める（str）'],
    ['isdigit', '数字か（str）'],
    ['isalpha', '英字か（str）'],
    ['count', '数える'],
    ['index', '位置'],
    ['append', '末尾に追加（list）'],
    ['extend', 'まとめて追加（list）'],
    ['insert', '位置を指定して追加（list）'],
    ['pop', '取り出して削除'],
    ['remove', '値を指定して削除'],
    ['sort', '並べ替え（list）'],
    ['reverse', '逆順に（list）'],
    ['copy', 'コピー'],
    ['clear', '空にする'],
    ['keys', 'キーの一覧（dict）'],
    ['values', '値の一覧（dict）'],
    ['items', 'キーと値の組（dict）'],
    ['get', 'なければ既定値（dict）'],
    ['add', '追加（set）'],
    ['update', 'まとめて更新'],
  ]),
};

const CATALOGS: Record<CatalogLanguage, LanguageCatalog> = {
  c: C_CATALOG,
  java: JAVA_CATALOG,
  python: PYTHON_CATALOG,
};

export function catalogFor(language: CatalogLanguage): LanguageCatalog {
  return CATALOGS[language];
}

// How many names from the code to offer at most.
const MAX_CODE_WORDS = 300;

// The names already written in the code, as Monaco's own word list would
// offer them (it is dropped as soon as a provider answers). Leaves out the
// word being typed, numbers, one-letter names and names the list already has.
export function codeWords(text: string, typing: string, known: ReadonlySet<string>): CompletionEntry[] {
  const seen = new Set<string>();
  const out: CompletionEntry[] = [];
  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
    const word = m[0];
    if (word.length < 2 || word === typing || known.has(word) || seen.has(word)) continue;
    seen.add(word);
    out.push({ label: word, kind: 'word' });
    if (out.length >= MAX_CODE_WORDS) break;
  }
  return out;
}

function withCodeWords(entries: CompletionEntry[], text: string, typing: string): CompletionEntry[] {
  return [...entries, ...codeWords(text, typing, new Set(entries.map((e) => e.label)))];
}

// The completion at the cursor: `before` is the line up to the cursor,
// `text` the whole code.
export function completionsAt(language: CatalogLanguage, before: string, text: string): CompletionResult {
  const catalog = CATALOGS[language];

  if (language === 'c') {
    const header = /^\s*#\s*include\s*[<"]([\w./]*)$/.exec(before);
    if (header) {
      return {
        entries: C_HEADERS.map((label) => ({ label, kind: 'module' })),
        replaceLength: header[1]!.length,
      };
    }
    const directive = /^\s*#\s*(\w*)$/.exec(before);
    if (directive) {
      return { entries: kw('include', 'define'), replaceLength: directive[1]!.length };
    }
  }

  if (language === 'python') {
    const module = /^\s*(?:import|from)\s+(\w*)$/.exec(before);
    if (module) {
      return {
        entries: PY_MODULES.map((label) => ({ label, kind: 'module' })),
        replaceLength: module[1]!.length,
      };
    }
  }

  // After a dot: members of what comes before it.
  const member = /(\S?)\.(\w*)$/.exec(before);
  if (member) {
    const typing = member[2]!;
    const replaceLength = typing.length;
    const qualifier = /([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\.\w*$/.exec(before)?.[1];
    // `3.` is a number, `...` is not a member access.
    if (!qualifier && (/[0-9.]/.test(member[1]!) || member[1] === '')) {
      return { entries: [], replaceLength };
    }
    const known = qualifier ? catalog.members[qualifier] : undefined;
    // A known class / module offers just its own members; anything else
    // (a variable) the common methods plus the code's names (fields).
    if (known) return { entries: known, replaceLength };
    return { entries: withCodeWords(catalog.genericMembers, text, typing), replaceLength };
  }

  const typing = /\w*$/.exec(before)![0];
  return { entries: withCodeWords(catalog.topLevel, text, typing), replaceLength: typing.length };
}
