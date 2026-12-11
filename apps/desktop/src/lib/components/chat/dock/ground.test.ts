// The ground under the dock's foot, under glass: the pane's frost at the dock's own place on the
// window. Its pseudo-element takes that place as a plain position by `inherit`, never the registered,
// not inherited `--frost-x` by `inherit`, which an engine may drop there: the frost would then stand
// at the window's corner, a band of another tone over the island.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sheet = readFileSync(
  new URL('../../../../../../../packages/design-system/src/styles/theme.css', import.meta.url),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//gu, '');
/** The body of the rule whose selector is `selector`, exactly. */
const rule = (selector: string): string => {
  const at = sheet.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`no rule ${selector}`);
  return sheet.slice(at, sheet.indexOf('}', at));
};

describe('the ground under the dock', () => {
  it('stands the frost at the dock’s place by a plain position its pseudo-element inherits', () => {
    expect(rule(':root[data-glass] [data-dock-float] > [data-dock]')).toContain(
      'background-position: calc(-1 * var(--frost-x)) calc(-1 * var(--frost-y));',
    );
    const ground = rule(':root[data-glass] [data-dock-float] > [data-dock]::before');
    expect(ground).toContain('background-position: inherit;');
    expect(ground).toContain('background-image: var(--pane-paint);');
    expect(sheet).not.toMatch(/--frost-[xy]:\s*inherit/u);
  });
});
