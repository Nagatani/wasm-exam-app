export declare const EXPORT_PARTS: readonly [
  'course',
  'schedule',
  'startCode',
  'release',
  'options',
  'hiddenTests',
  'solutions',
  'wrongAnswers',
  'explanations',
  'objectives',
  'aiHints',
  'bank',
  'images',
];
export type ExportPart = (typeof EXPORT_PARTS)[number];
export declare const IMPORT_PARTS: readonly [
  'hiddenTests',
  'solutions',
  'wrongAnswers',
  'explanations',
  'objectives',
  'aiHints',
  'bank',
];
export type ImportPart = (typeof IMPORT_PARTS)[number];
