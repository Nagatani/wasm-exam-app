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
  it('the defaults: completion on, auto-closing on, no wrap, 14px', () => {
    const o = toMonacoOptions(DEFAULT_EDITOR_SETTINGS);
    assert.equal(o.fontSize, 14);
    assert.equal(o.wordWrap, 'off');
    assert.deepEqual(o.quickSuggestions, { other: 'on', comments: 'off', strings: 'off' });
    assert.equal(o.suggestOnTriggerCharacters, true);
    assert.ok(Object.values(o.suggest!).every((v) => v === true));
    assert.deepEqual(o.parameterHints, { enabled: true });
    assert.equal(o.autoClosingBrackets, 'languageDefined');
    assert.equal(o.autoClosingQuotes, 'languageDefined');
  });

  it("Monaco's own word list stays off: the providers add the code's words themselves", () => {
    assert.equal(toMonacoOptions(DEFAULT_EDITOR_SETTINGS).wordBasedSuggestions, 'off');
  });

  it('turning the aids off disables every suggestion (Ctrl+Space too) and auto-closing', () => {
    const o = toMonacoOptions({ fontSize: 20, wordWrap: true, suggestions: false, autoClosing: false });
    assert.equal(o.wordWrap, 'on');
    assert.equal(o.quickSuggestions, false);
    assert.equal(o.suggestOnTriggerCharacters, false);
    assert.ok(Object.keys(o.suggest!).length > 20);
    assert.ok(Object.values(o.suggest!).every((v) => v === false));
    assert.deepEqual(o.parameterHints, { enabled: false });
    assert.equal(o.autoClosingBrackets, 'never');
    assert.equal(o.autoClosingQuotes, 'never');
  });

  it("an exam with completion off wins over the browser's setting", () => {
    const o = toMonacoOptions(DEFAULT_EDITOR_SETTINGS, false);
    assert.equal(o.quickSuggestions, false);
    assert.equal(o.suggestOnTriggerCharacters, false);
    assert.ok(Object.values(o.suggest!).every((v) => v === false));
    // The other aids are the student's own choice.
    assert.equal(o.autoClosingBrackets, 'languageDefined');
  });
});
