// The line at a pane's head's foot comes from the stylesheet: always, for every head in a pane (the
// inner one where a pane under the head goes on from it, `data-head-on`) and for a `line` bar outside
// one (paneHead.dom.test.ts has who marks what).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sheet = readFileSync(new URL('../../../styles/theme.css', import.meta.url), 'utf8');

describe('the foot line of a pane’s head', () => {
  it('is drawn always, for a `line` bar and every head in a pane, over what scrolls under it', () => {
    expect(sheet).toMatch(
      new RegExp(
        String.raw`\[data-pane-head\]\[data-line\],\s+\[data-pane\] \[data-pane-head\]:not\(\.pointer-events-none\) \{` +
          String.raw`\s+box-shadow: 0 1px 0 var\(--line\);`,
      ),
    );
    // A pane's head over a pane whose head goes on from it leaves the line to that one.
    expect(sheet).toMatch(
      /\[data-pane\]:has\(\[data-pane\]\[data-head-on\] \[data-pane-head\]\) > \[data-pane-head\] \{\s+box-shadow: none;/,
    );
    // Not only while scrolled or split: nothing else draws it.
    expect(sheet).not.toMatch(/\[data-split\]/);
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
