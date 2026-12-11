import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clampFontSize,
  DEFAULT_EDITOR_SETTINGS,
  parseEditorSettings,
  toMonacoOptions,
} from './editorSettings.ts';

describe('parseEditorSettings', () => {
  it('falls back to the defaults for missing or broken data', () => {
    assert.deepEqual(parseEditorSettings(null), DEFAULT_EDITOR_SETTINGS);
    assert.deepEqual(parseEditorSettings('not json'), DEFAULT_EDITOR_SETTINGS);
    assert.deepEqual(parseEditorSettings('42'), DEFAULT_EDITOR_SETTINGS);
    assert.deepEqual(parseEditorSettings('null'), DEFAULT_EDITOR_SETTINGS);
  });

  it('keeps valid fields and defaults the rest', () => {
    assert.deepEqual(parseEditorSettings('{"fontSize":18,"suggestions":false}'), {
      ...DEFAULT_EDITOR_SETTINGS,
      fontSize: 18,
      suggestions: false,
    });
    assert.deepEqual(parseEditorSettings('{"wordWrap":"yes","autoClosing":0}'), DEFAULT_EDITOR_SETTINGS);
  });

  it('clamps the font size into range', () => {
    assert.equal(parseEditorSettings('{"fontSize":3}').fontSize, 12);
    assert.equal(parseEditorSettings('{"fontSize":99}').fontSize, 24);
    assert.equal(clampFontSize(15.6), 16);
    assert.equal(clampFontSize(Number.NaN), DEFAULT_EDITOR_SETTINGS.fontSize);
  });
});

describe('toMonacoOptions', () => {
  it('the defaults reproduce the editor as it was (aids on, no wrap, 14px)', () => {
    assert.deepEqual(toMonacoOptions(DEFAULT_EDITOR_SETTINGS), {
      fontSize: 14,
      wordWrap: 'off',
      quickSuggestions: { other: 'on', comments: 'off', strings: 'off' },
      suggestOnTriggerCharacters: true,
      wordBasedSuggestions: 'matchingDocuments',
      autoClosingBrackets: 'languageDefined',
      autoClosingQuotes: 'languageDefined',
    });
  });

  it('turning the aids off disables suggestions and auto-closing', () => {
    const o = toMonacoOptions({ fontSize: 20, wordWrap: true, suggestions: false, autoClosing: false });
    assert.equal(o.wordWrap, 'on');
    assert.equal(o.quickSuggestions, false);
    assert.equal(o.suggestOnTriggerCharacters, false);
    assert.equal(o.wordBasedSuggestions, 'off');
    assert.equal(o.autoClosingBrackets, 'never');
    assert.equal(o.autoClosingQuotes, 'never');
  });
});
