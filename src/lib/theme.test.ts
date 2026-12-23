import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EDITOR_THEMES } from '../runner/monacoThemes.ts';
import { DEFAULT_THEME, parseTheme, THEMES } from './theme.ts';

const css = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');

/** The --pal-* hex values of a theme's block in tokens.css. */
function palette(theme: string): Record<string, string> {
  const block = css.match(new RegExp(`\\[data-theme='${theme}'\\] \\{([^}]*)\\}`))?.[1];
  assert.ok(block, `tokens.css has no palette for ${theme}`);
  return Object.fromEntries([...block.matchAll(/--pal-([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('parseTheme keeps every known theme and falls back to the default', () => {
  for (const { id } of THEMES) assert.equal(parseTheme(id), id);
  assert.equal(parseTheme(null), DEFAULT_THEME);
  assert.equal(parseTheme('sepia'), DEFAULT_THEME);
});

const ACCENTS = ['red', 'orange', 'yellow', 'green', 'purple', 'accent'];

for (const { id } of THEMES) {
  test(`${id}: defines the same palette entries as the default theme`, () => {
    assert.deepEqual(Object.keys(palette(id)).sort(), Object.keys(palette(DEFAULT_THEME)).sort());
  });

  test(`${id}: the editor background is the page background`, () => {
    assert.equal(EDITOR_THEMES[id].colors.background, palette(id).bg);
  });

  test(`${id}: text and control colors meet their contrast targets`, () => {
    const pal = palette(id);
    const low: string[] = [];
    const check = (fg: string, bg: string, min: number) => {
      const ratio = contrast(pal[fg], pal[bg]);
      if (!(ratio >= min)) low.push(`${fg} on ${bg}: ${ratio.toFixed(2)} < ${min}`);
    };
    for (const bg of ['bg', 'surface', 'surface-hover']) {
      for (const fg of ['fg', 'muted']) check(fg, bg, 4.5);
    }
    for (const accent of ACCENTS) {
      for (const bg of ['bg', 'surface']) check(accent, bg, 4.5);
      check('on-accent', accent, 4.5);
    }
    for (const bg of ['bg', 'surface']) check('border-strong', bg, 3);
    for (const bg of ['control', 'control-hover']) check('fg', bg, 4.5);
    assert.deepEqual(low, []);
  });
}
