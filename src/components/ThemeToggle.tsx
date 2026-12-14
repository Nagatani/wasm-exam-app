import { useTheme } from '../contexts/useTheme';

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();

  const label = theme === 'dark' ? 'ライトモードに切り替え' : 'ダークモードに切り替え';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={label}
      aria-label={label}
      className="btn whitespace-nowrap font-normal"
    >
      {theme === 'dark' ? (
        <>
          <span aria-hidden="true">☀️</span> ライト
        </>
      ) : (
        <>
          <span aria-hidden="true">🌙</span> ダーク
        </>
      )}
    </button>
  );
}
