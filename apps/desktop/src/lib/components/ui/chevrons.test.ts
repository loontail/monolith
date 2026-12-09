// The chevrons' rules (styles/theme.css): what opens something turns its chevron by its button's
// `aria-expanded` in a move's time, a dropdown's flipped and a disclosure's turned down; the page
// is checked in chevrons.dom.test.ts.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const theme = readFileSync(new URL('../../../styles/theme.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

describe('a chevron', () => {
  it('of a dropdown flips while what it opens is open, by the button it stands in', () => {
    expect(theme).toContain(
      ":is(button, [role='button'])[aria-expanded='true'] .lucide-chevron-down {\n  rotate: 180deg;\n}",
    );
    expect(theme).toMatch(
      /:is\(button, \[role='button'\]\) \.lucide-chevron-down \{\s*transition: rotate var\(--motion-move\) var\(--ease\);\s*\}/u,
    );
  });

  it('of a disclosure turns down while open, by its own data-open or its button', () => {
    expect(theme).toMatch(
      /@utility chevron-turn \{\s*transition: rotate var\(--motion-move\) var\(--ease\);\s*&\[data-open\],\s*:is\(button, \[role='button'\]\)\[aria-expanded='true'\] & \{\s*rotate: 90deg;/u,
    );
  });
});
