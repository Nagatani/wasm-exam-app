import { useId } from 'react';
import { useTheme } from '../contexts/useTheme';
import { THEMES } from '../lib/theme';

/**
 * 表示テーマ: one radio button per theme, each drawn as a small sample of the
 * theme. A sample's own data-theme makes the --color-* tokens inside it that
 * theme's (tokens.css).
 */
export function ThemePicker() {
  const { theme, setTheme } = useTheme();
  const name = useId();

  return (
    <fieldset className="theme-picker">
      <legend className="theme-picker__legend">表示テーマ</legend>
      <div className="theme-picker__options">
        {THEMES.map(({ id, label }) => (
          <label key={id} className="theme-picker__option">
            <input
              type="radio"
              name={name}
              value={id}
              checked={theme === id}
              onChange={() => setTheme(id)}
              className="sr-only"
            />
            <span className="theme-picker__sample" data-theme={id} aria-hidden="true">
              <span className="theme-picker__text">Aa</span>
              <span className="theme-picker__accent" />
            </span>
            <span className="theme-picker__label">{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
