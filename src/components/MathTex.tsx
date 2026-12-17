import { useEffect, useRef } from 'react';

type RenderTex = (typeof import('../lib/katexRender'))['renderTex'];

let rendererPromise: Promise<RenderTex> | null = null;

function loadRenderer(): Promise<RenderTex> {
  if (!rendererPromise) {
    rendererPromise = import('../lib/katexRender').then((m) => m.renderTex);
    // A failed chunk load (e.g. offline) must not stay memoized: the next
    // math on the page tries again.
    rendererPromise.catch(() => {
      rendererPromise = null;
    });
  }
  return rendererPromise;
}

interface MathTexProps {
  tex: string;
  display: boolean;
}

/**
 * One math expression of a Markdown statement. React renders an empty element
 * and never children into it; the effect writes the TeX source as plain text
 * (shown while KaTeX loads, and kept if it can't load), then lets KaTeX
 * replace it. KaTeX builds the DOM itself, so no dangerouslySetInnerHTML.
 */
export function MathTex({ tex, display }: MathTexProps) {
  const ref = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.textContent = display ? `$$${tex}$$` : `$${tex}$`;
    let cancelled = false;
    loadRenderer().then(
      (renderTex) => {
        if (!cancelled) renderTex(tex, element, display);
      },
      () => {
        // Keep the source text visible.
      },
    );
    return () => {
      cancelled = true;
    };
  }, [tex, display]);

  // Always a <span>, so display math written inside a paragraph (`$$…$$`
  // mid-text) stays valid inside <p>; KaTeX's display output is a block-level
  // span itself.
  return <span ref={ref} className={display ? 'math math--display' : 'math'} />;
}
