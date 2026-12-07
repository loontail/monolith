// The system's reduced transparency (tokens.css): the glass stands opaque, as with more contrast
// asked for, and nothing blurs; the strength of the lines and the words is contrast's alone.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

/** The custom properties set in the first block of the media query `query`, by name. */
function inMedia(query: string): Record<string, string> {
  const at = css.indexOf(`@media ${query}`);
  if (at < 0) throw new Error(`no @media ${query}`);
  const body = /\{[^{}]*\{([^{}]*)\}/.exec(css.slice(at))?.[1] ?? '';
  return Object.fromEntries(
    [...body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], (m[2] ?? '').trim()]),
  );
}

describe('reduced transparency', () => {
  const reduced = inMedia('(prefers-reduced-transparency: reduce)');
  const contrast = inMedia('(prefers-contrast: more)');

  it('turns every blur off', () => {
    for (const name of [
      'frost-filter',
      'frost-plate-filter',
      'frost-lifted-filter',
      'frost-head-filter',
      'scrim-blur',
    ])
      expect(reduced[name], name).toBe('none');
  });

  it('makes what floats and every pane opaque, as more contrast does', () => {
    for (const name of [
      'frost',
      'frost-plate',
      'frost-lifted',
      'frost-head-cover',
      'scrim-glass',
      'pane-cover',
      'pane-sheen',
      'side-pane',
      'well-cover',
      'well-on-pane',
      'card-veil',
    ])
      expect(reduced[name], name).toBe(contrast[name]);
    // What floats on the sheet's tone too.
    expect(reduced['frost-cover']).toBe('100%');
  });

  it('leaves the lines, the rims and the words to contrast', () => {
    for (const name of ['line', 'line-strong', 'edge', 'focus', 'fg-muted', 'fg-faint', 'rim', 'rim-light'])
      expect(reduced[name], name).toBeUndefined();
  });

  it('holds for both themes, after their own blocks', () => {
    const at = css.indexOf('@media (prefers-reduced-transparency: reduce)');
    expect(css.slice(at)).toMatch(
      /^@media \(prefers-reduced-transparency: reduce\) \{\s*:root,\s*\[data-theme\] \{/u,
    );
    expect(css.lastIndexOf("[data-theme='light'] {", at)).toBeGreaterThan(0);
  });
});
