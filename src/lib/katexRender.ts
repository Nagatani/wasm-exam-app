// Loaded only through MathTex's dynamic import(), so KaTeX (JS + CSS + fonts)
// is fetched by the pages whose statement actually contains math, never as
// part of the main bundle. Vite emits the CSS and the fonts it references
// under /assets, served from our own origin (no CDN, no CSP change).
import katex from 'katex';
import 'katex/dist/katex.min.css';

/**
 * Renders `tex` into `element`, replacing its contents. Never throws on bad
 * TeX: KaTeX shows the source in the error color with the message as its
 * title, so a teacher sees the mistake in the preview. `trust: false` (the
 * default, stated here on purpose) keeps `\href`, `\url`, `\includegraphics`
 * and `\htmlClass`-style commands from producing links or HTML attributes.
 */
export function renderTex(tex: string, element: HTMLElement, displayMode: boolean): void {
  katex.render(tex, element, {
    displayMode,
    throwOnError: false,
    trust: false,
    strict: 'ignore',
    output: 'htmlAndMathml',
  });
}
