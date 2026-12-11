// What opens a menu or a popover opens at the press and the page under it then takes no pointer: a
// pressed look on it would come for a frame or two and go before its open look. The stylesheet
// draws none on it, by the `down` variant and by every glass press.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sheet = readFileSync(new URL('../../../styles/theme.css', import.meta.url), 'utf8');

/** Every rule of the sheet whose selector presses (`:active`) and changes a veil or a ground. */
function presses(): string[] {
  const out: string[] = [];
  for (const match of sheet.matchAll(/([^{};]*:active[^{]*)\{([^{}]*)\}/g)) {
    const [, selector = '', body = ''] = match;
    if (/--veil|background-color/.test(body)) out.push(selector.replace(/\s+/g, ' ').trim());
  }
  return out;
}

describe('a press', () => {
  it('is never drawn on what opens a popup', () => {
    expect(sheet).toMatch(
      /@custom-variant down \(&:active:not\(:disabled, \[aria-disabled='true'\], \[aria-haspopup\]\)\);/,
    );
    const found = presses();
    expect(found.length).toBeGreaterThan(5);
    // Each keeps a popup's trigger out, but where the press draws what its open look draws too (the
    // ghost's plate, the main button's light), a segment's (no segment opens anything) and a rule
    // that only says what is not pressed.
    const open = found.filter(
      (s) =>
        !s.includes('[aria-haspopup]') &&
        !/^&:hover:not\(:disabled, \[aria-disabled='true'\]\),( &\[aria-expanded='true'\],)? &:active/.test(
          s,
        ) &&
        !s.includes("[aria-checked='true']") &&
        !s.includes(':not(:active'),
    );
    expect(open).toEqual([]);
  });
});
