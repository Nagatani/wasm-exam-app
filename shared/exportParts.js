// What a teacher may leave out of an exported exam file (docs/exam-json.md).
// The export page offers them, the server drops the others
// (server/src/lib/exportParts.ts); an item left out has its default in the file.
export const EXPORT_PARTS = /** @type {const} */ ([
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
]);

// What an import may leave out as well. The settings aren't here: the import
// page has each of them in its form.
export const IMPORT_PARTS = /** @type {const} */ ([
  'hiddenTests',
  'solutions',
  'wrongAnswers',
  'explanations',
  'objectives',
  'aiHints',
  'bank',
]);
