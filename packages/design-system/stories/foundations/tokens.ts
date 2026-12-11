// The tokens as the stylesheets write them, for the Foundations stories: each custom property of a
// block (`:root`, `[data-theme='dark']`, `@theme inline`), with its value and the comment over it.
// The stories draw each by its name (`var(--…)`), so what they show is what the app has.

import THEME_CSS from '../../src/styles/theme.css?raw';
import TOKENS_CSS from '../../src/styles/tokens.css?raw';

export interface Token {
  /** `--ground` */
  readonly name: string;
  /** As written. */
  readonly value: string;
  /** The comment that stands over it, or over the run of tokens it is in. */
  readonly note: string;
}

/** The declarations at the top level of the first block whose head is `head`. */
export function blockTokens(css: string, head: string): Token[] {
  const start = css.indexOf(`${head} {`);
  if (start < 0) return [];
  let depth = 0;
  let at = css.indexOf('{', start);
  const tokens: Token[] = [];
  let note = '';
  while (at < css.length) {
    const char = css[at];
    if (char === '/' && css[at + 1] === '*') {
      const end = css.indexOf('*/', at + 2);
      if (depth === 1)
        note = css
          .slice(at + 2, end)
          .replace(/\s*\n\s*\*?\s*/g, ' ')
          .trim();
      at = end + 2;
      continue;
    }
    if (char === '{') depth++;
    else if (char === '}') {
      depth--;
      if (depth === 0) break;
    } else if (depth === 1 && char === '-' && css[at + 1] === '-') {
      const end = css.indexOf(';', at);
      const [name, ...value] = css.slice(at, end).split(':');
      tokens.push({ name: (name ?? '').trim(), value: value.join(':').trim().replace(/\s+/g, ' '), note });
      at = end + 1;
      continue;
    }
    at++;
  }
  return tokens;
}

/** The runs of tokens under one comment each, in their order. */
export function byNote(tokens: readonly Token[]): { note: string; tokens: Token[] }[] {
  const runs: { note: string; tokens: Token[] }[] = [];
  for (const token of tokens) {
    const last = runs.at(-1);
    if (last && last.note === token.note) last.tokens.push(token);
    else runs.push({ note: token.note, tokens: [token] });
  }
  return runs;
}

/** The first sentence of a note, for a heading. */
export const headOf = (note: string): string => /^[^.:]*[.:]?/.exec(note)?.[0]?.replace(/[.:]$/, '') ?? note;

/** Dusk's colours and the rest of its tokens; Fog's are named the same. */
export const DUSK = blockTokens(TOKENS_CSS, "[data-theme='dark']");
export const FOG = blockTokens(TOKENS_CSS, "[data-theme='light']");
/** The sizes, type and motion of both themes. */
export const ROOT = blockTokens(TOKENS_CSS, ':root');
/** What Tailwind builds utilities of: `--text-*`, `--radius-*`, `--spacing-*`, `--shadow-*`. */
export const THEME = blockTokens(THEME_CSS, '@theme inline');

/** The tokens whose names start so. */
export const named = (tokens: readonly Token[], prefix: string): Token[] =>
  tokens.filter((t) => t.name.startsWith(prefix) && !t.name.includes('*'));

/** The value of a token where it applies, as the browser computes it. */
export function computed(name: string, at: Element = document.documentElement): string {
  return getComputedStyle(at).getPropertyValue(name).trim();
}
