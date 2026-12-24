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

/** A percentage token of tokens.css, as a fraction. */
function percent(token: string): number {
  const value = css.match(new RegExp(`--${token}: (\\d+)%;`))?.[1];
  assert.ok(value, `tokens.css has no --${token}`);
  return Number(value) / 100;
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** `color` at opacity `alpha` over `bg`. */
function over(color: string, bg: string, alpha: number): string {
  const [a, b] = [channels(color), channels(bg)];
  return toHex(a.map((v, i) => v * alpha + b[i] * (1 - alpha)));
}

/** color-mix(a share, b), in sRGB: close enough to the page's oklab here. */
const mix = (a: string, b: string, share: number) => over(a, b, share);

test('public/theme.js knows every theme and the storage key', () => {
  const script = readFileSync(new URL('../../public/theme.js', import.meta.url), 'utf8');
  assert.ok(script.includes(`^(${THEMES.map((t) => t.id).join('|')})$`));
  const context = readFileSync(new URL('../contexts/ThemeContext.tsx', import.meta.url), 'utf8');
  const key = context.match(/STORAGE_KEY = '([^']+)'/)?.[1];
  assert.ok(key && script.includes(`'${key}'`));
});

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

  test(`${id}: code, comments and line numbers in the editor are readable`, () => {
    const { colors, rules } = EDITOR_THEMES[id];
    const low = Object.entries({ foreground: colors.foreground, ...rules, lineNumber: colors.lineNumber })
      .map(([name, color]) => ({ name, ratio: contrast(color, colors.background) }))
      .filter(({ name, ratio }) => ratio < (name === 'lineNumber' ? 3 : 4.5))
      .map(({ name, ratio }) => `${name}: ${ratio.toFixed(2)}`);
    assert.deepEqual(low, []);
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
    // Colored text on a tint of its color (badges 15%, callouts 10%) and on
    // a button face, where only --ink of the tone is left.
    const ink = percent('ink');
    for (const accent of ACCENTS) {
      const text = mix(pal[accent], pal.fg, ink);
      for (const bg of ['bg', 'surface']) {
        for (const tint of ['tint-soft', 'tint-medium']) {
          const ratio = contrast(text, over(pal[accent], pal[bg], percent(tint)));
          if (!(ratio >= 4.5)) low.push(`${accent} text on its ${tint} over ${bg}: ${ratio.toFixed(2)}`);
        }
      }
      const onButton = contrast(text, pal.control);
      if (!(onButton >= 4.5)) low.push(`${accent} text on control: ${onButton.toFixed(2)}`);
    }
    for (const bg of ['bg', 'surface']) check('border-strong', bg, 3);
    for (const bg of ['control', 'control-hover']) check('fg', bg, 4.5);
    assert.deepEqual(low, []);
  });
}
