// Chevrons say whether what they open is open: a dropdown's flips, a disclosure's turns down, each
// by the `aria-expanded` of the button it stands in (styles/theme.css, the rules chevrons.test.ts
// reads), so every trigger has it without a word of its own.

import { afterEach, describe, expect, it } from 'vitest';
import { $, all, cleanup, click, press, show } from './dom';
import Chevrons from './fixtures/Chevrons.svelte';

afterEach(cleanup);

/** A dropdown's chevron while what it opens is open: flipped. */
const FLIP = ":is(button, [role='button'])[aria-expanded='true'] .lucide-chevron-down";
/** A disclosure's chevron while what it shows is shown: turned down. */
const TURN = ":is(button, [role='button'])[aria-expanded='true'] .chevron-turn";

/** The chevron of what opens something: the button's own chevron down. */
const chevron = (button: HTMLElement): Element => {
  const found = button.querySelector('.lucide-chevron-down');
  if (!found) throw new Error(`${button.id || button.textContent}: no chevron`);
  return found;
};

describe('a chevron', () => {
  it.each(['#select', '#button', '#plate', '#crumb', '[data-split-more]'])(
    'of %s flips while what it opens is open, and back once it closes',
    async (at) => {
      show(Chevrons, {});
      const trigger = $(at);
      expect(chevron(trigger).matches(FLIP)).toBe(false);
      await click(trigger);
      expect(all('[data-overlay]')).not.toEqual([]);
      expect(chevron(trigger).matches(FLIP)).toBe(true);
      await press('Escape');
      expect(chevron(trigger).matches(FLIP)).toBe(false);
    },
  );

  it('of a disclosure turns down while what it shows is shown', async () => {
    show(Chevrons, {});
    const toggle = all('button[aria-expanded]').find((b) => b.textContent?.includes('Details'));
    if (!toggle) throw new Error('no disclosure');
    const turn = toggle.querySelector('.chevron-turn');
    expect(turn?.matches(TURN)).toBe(false);
    await click(toggle);
    expect(turn?.matches(TURN)).toBe(true);
  });
});
