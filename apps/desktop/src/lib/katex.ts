// Formulas (W3-06b; ide §6 "Math", ide-program §2.2): KaTeX 0.19.1 (MIT) draws TeX as DOM
// nodes it builds itself (`katex.render` appends elements; no HTML string, no {@html}).
// It is loaded lazily, with its stylesheet and fonts, the first time a formula shows.
//
// Hostile TeX (brief 9.2): nothing is trusted, so a formula can make no link, load nothing
// and set no class, id or style. A formula that asks for any of that (\href, \url,
// \includegraphics, the \html* commands) is not drawn at all: it shows as its source text.
// `maxExpand` and `maxSize` stop macro bombs and huge boxes; any error (`throwOnError`)
// leaves the formula as its source text too.

import katex, { type KatexOptions } from 'katex';
import 'katex/dist/katex.min.css';

export const KATEX_OPTIONS: Readonly<KatexOptions> = {
  trust: false,
  throwOnError: true,
  strict: 'ignore',
  maxSize: 20,
  maxExpand: 500,
  output: 'htmlAndMathml',
  globalGroup: false,
};

/** The options of one rendering; `asked` turns true when the TeX asked to be trusted. */
function options(display: boolean, seen: { asked: boolean }): KatexOptions {
  return {
    ...KATEX_OPTIONS,
    displayMode: display,
    trust: () => {
      seen.asked = true;
      return false;
    },
  };
}

/** Draws `tex` into `el`; false (nothing drawn) when KaTeX refuses it or it asked for trust. */
export function renderMath(el: HTMLElement, tex: string, display: boolean): boolean {
  const seen = { asked: false };
  try {
    katex.render(tex, el, options(display, seen));
    if (!seen.asked) return true;
  } catch {
    // Refused: shown as its source.
  }
  el.replaceChildren();
  return false;
}

/** The same rendering as markup, or null where the view shows the source (tests: no DOM). */
export function mathMarkup(tex: string, display: boolean): string | null {
  const seen = { asked: false };
  try {
    const out = katex.renderToString(tex, options(display, seen));
    return seen.asked ? null : out;
  } catch {
    return null;
  }
}
