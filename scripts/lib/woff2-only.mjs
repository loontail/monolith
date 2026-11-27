// KaTeX's style sheet lists each of its fonts three times: woff2, woff and ttf. The webview takes
// the first one it supports, woff2 (WebView2, WebKit), so the other two were 816 KB of the build
// that nothing loads (design-system.md 8, DS-4: the bundle). Only the woff2 stay. Imported by
// apps/desktop/vite.config.js; no Node APIs here.

/** KaTeX's style sheet, by its path in the package. */
const KATEX_CSS = /[\\/]katex[\\/]dist[\\/]katex(?:\.min)?\.css(?:\?|$)/;

/** A font source after the first one of a list, in woff or ttf. */
const LATER_SOURCE = /,\s*url\(\s*["']?[^)"']+\.(?:woff|ttf)["']?\s*\)\s*format\(\s*["'](?:woff|truetype)["']\s*\)/g;

/**
 * A style sheet whose `@font-face` sources are woff2 alone: the woff and ttf sources that follow a
 * woff2 one go.
 * @param {string} css
 * @returns {string}
 */
export function woff2OnlyCss(css) {
  return css.replace(/@font-face\s*\{[^}]*\}/g, (rule) =>
    /\.woff2["']?\s*\)\s*format\(\s*["']woff2["']\s*\)/.test(rule) ? rule.replace(LATER_SOURCE, '') : rule,
  );
}

/**
 * @typedef {object} Woff2OnlyPlugin
 * @property {string} name
 * @property {'pre'} enforce
 * @property {(code: string, id: string) => { code: string, map: null } | null} transform
 */

/**
 * The Vite plugin: before Vite reads the sheet's `url()`s, so the other files are never emitted.
 * @returns {Woff2OnlyPlugin}
 */
export function woff2Only() {
  return {
    name: 'monolith-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      return KATEX_CSS.test(id) ? { code: woff2OnlyCss(code), map: null } : null;
    },
  };
}
