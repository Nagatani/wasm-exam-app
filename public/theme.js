// Applies the stored theme before the first paint (a blocking classic script:
// the app's own module runs too late, and the CSP allows no inline script).
// The theme ids are those of src/lib/theme.ts (checked by theme.test.ts).
try {
  var theme = localStorage.getItem('wasm-exam-chosen-theme');
  if (/^(white|light|dark|black)$/.test(theme)) document.documentElement.dataset.theme = theme;
} catch {
  // No storage: the default theme.
}
