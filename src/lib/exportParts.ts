import { EXPORT_PARTS, IMPORT_PARTS, type ExportPart, type ImportPart } from '../../shared/exportParts.js';

// What the export and import pages let a teacher leave out, as shown there.

export { EXPORT_PARTS, IMPORT_PARTS, type ExportPart, type ImportPart };

interface PartInfo {
  label: string;
  help: string;
}

const PARTS: Record<ExportPart, PartInfo> = {
  course: { label: 'クラス', help: 'クラスの名前と学期。取り込むときに同じ名前のクラスを選びます' },
  schedule: { label: '日程', help: '公開開始・受付終了・目安の期限' },
  startCode: { label: '開始の合言葉', help: '試験のみ' },
  release: { label: '公開の設定', help: '公開ステータス、得点の返却待ち、結果と解答例の公開' },
  options: { label: '受験の設定', help: '入力補完、問題の順番、受験中の演習、お試し試験' },
  hiddenTests: { label: '非公開のテストケース', help: 'オフにすると、サンプルだけを書き出します' },
  solutions: { label: '解答例', help: 'オフにすると、取り込んだ後に検証できません' },
  wrongAnswers: { label: '誤答例', help: 'テストケースの確認用のコード' },
  explanations: { label: '解説', help: '正解した生徒に見せる解説と、解答例を見せる設定' },
  objectives: { label: '学習のねらい', help: '単元とねらい、問題との対応' },
  aiHints: { label: 'AIヒントの設定', help: '使うかどうかと、段階の上限' },
  bank: { label: 'タグと問題バンクの公開', help: '問題を探すためのタグと、公開の設定' },
  images: { label: '画像', help: '問題文・解説・説明の画像。オフにすると、別のサーバーでは表示されません' },
};

export const partInfo = (part: ExportPart): PartInfo => PARTS[part];

export const PART_GROUPS: { title: string; parts: ExportPart[] }[] = [
  { title: '試験・演習の設定', parts: ['course', 'schedule', 'startCode', 'release', 'options'] },
  {
    title: '問題の内容',
    parts: ['hiddenTests', 'solutions', 'wrongAnswers', 'explanations', 'objectives', 'aiHints', 'bank', 'images'],
  },
];

/** What a student mustn't see. */
export const SECRET_PARTS: readonly ExportPart[] = ['startCode', 'hiddenTests', 'solutions', 'wrongAnswers', 'explanations'];

/** The warning for a file with these; null when none of them gives an answer away. */
export function secretsNote(chosen: ReadonlySet<ExportPart>): string | null {
  const secrets = SECRET_PARTS.filter((p) => chosen.has(p));
  if (secrets.length === 0) return null;
  return `ファイルに${secrets.map((p) => PARTS[p].label).join('・')}が入ります。生徒の手に渡らないように扱ってください。`;
}

/** Where leaving a part out means something else than on the export page. */
export const IMPORT_HELP: Partial<Record<ImportPart, string>> = {
  hiddenTests: 'オフにすると、サンプルだけになります',
  solutions: 'オフにすると、解答例での検証ができません',
  bank: 'オフにすると、タグを外し、すべて問題バンク非公開にします',
};
