import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ALL_LANGUAGES, isUntouchedTemplate, LANGUAGE_TEMPLATE } from './language.ts';

describe('language metadata', () => {
  it('every language has a starter template', () => {
    for (const lang of ALL_LANGUAGES) assert.ok(LANGUAGE_TEMPLATE[lang].length > 0);
  });

  it('isUntouchedTemplate: blank or an unedited template only', () => {
    assert.equal(isUntouchedTemplate(''), true);
    // The Java skeleton saved before the judge moved to JDK 25.
    assert.equal(
      isUntouchedTemplate(LANGUAGE_TEMPLATE.JAVA.replace('Java 25（JEP 512）: クラス宣言なしのコンパクトソースファイル', 'JEP 495: クラス宣言なしの簡易ソースファイル')),
      true,
    );
    assert.equal(isUntouchedTemplate('  \n'), true);
    for (const lang of ALL_LANGUAGES) assert.equal(isUntouchedTemplate(LANGUAGE_TEMPLATE[lang]), true);
    assert.equal(isUntouchedTemplate(LANGUAGE_TEMPLATE.C + '// edited'), false);
    assert.equal(isUntouchedTemplate('print(1)'), false);
  });
});
