// The line at a pane's head's foot comes from the stylesheet: for a `line` bar, and for every head of
// a pane that is scrolled or split (paneHead.dom.test.ts has who sets what).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sheet = readFileSync(new URL('../../../styles/theme.css', import.meta.url), 'utf8');

describe('the foot line of a pane’s head', () => {
  it('is drawn for a `line` bar, and in a scrolled or split pane, over what scrolls under it', () => {
    // Not by a plate of tools that floats over the pane (`float`): what scrolls runs on under it.
    expect(sheet).toMatch(
      new RegExp(
        String.raw`\[data-pane-head\]\[data-line\],\s+\[data-pane\]:is\(\[data-scrolled\], \[data-split\]\) \[data-pane-head\]:not\(\[data-float\]\) \{` +
          String.raw`\s+box-shadow: 0 1px 0 var\(--line\);`,
      ),
    );
    // Over what scrolls under it: in its pane's flow, or over its scroller as a glass head.
    const rule = sheet.slice(sheet.indexOf('[data-pane-head][data-line]'));
    expect(rule).toMatch(/&:not\(\[data-over\]\) \{\s+position: relative;\s+z-index: 1;/);
    expect(sheet).toMatch(/\[data-pane-head\]\[data-over\] \{\s+background-color: var\(--surface\);/);
  });

  it('stays under forced colours, where shadows are dropped', () => {
    const rule = sheet.slice(sheet.indexOf('[data-pane-head][data-line]'));
    expect(rule.slice(0, rule.indexOf('\n  }\n'))).toMatch(
      /@media \(forced-colors: active\) \{\s+border-bottom: 1px solid var\(--line\);/,
    );
  });
});
