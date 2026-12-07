// Find's popup in a DOM, over the dev mocks' atlas: Aa and .* in its field where it has room, the
// first rows of its Filters menu where it has not, the plate one row either way; Alt+C and Alt+R
// switch them from the field and from that menu; what is on in the menu latches Filters.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, click, settle, show } from '../../ui/dom';
import WindowOf from './FindWindow.svelte';

const FindWindow = WindowOf as unknown as Component<Record<string, unknown>>;

let repo: RepoState;

/** Alt and a letter, as the keys press it, on what has the focus (or `on`). */
async function alt(code: 'KeyC' | 'KeyR', on: Element | null = document.activeElement) {
  on?.dispatchEvent(new KeyboardEvent('keydown', { code, altKey: true, bubbles: true, cancelable: true }));
  await settle();
}

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  repo.find.open(false);
});
afterEach(async () => {
  repo.find.close();
  await cleanup();
});

describe("Find's Aa and .*", () => {
  it('stand in its field where it has room, Alt+C and Alt+R there switching them', async () => {
    show(FindWindow, { projectId: ATLAS, repo });
    await settle();
    expect(all('[data-find-window] [data-find-top]')).toHaveLength(1);
    const toggles = all('[data-find-window] [data-field-box] [data-find-toggle]');
    expect(toggles.map((t) => t.dataset.findToggle)).toEqual(['case', 'regex']);
    $('input[data-find-text]').focus();
    await alt('KeyC');
    expect([repo.find.conditions.cased, toggles[0]?.getAttribute('aria-pressed')]).toEqual([true, 'true']);
    // On, the tint of the ink and its ring, which the pointer never gives; not the chosen plate.
    expect(toggles[0]?.className).toContain('glass-toggled');
    expect(toggles[0]?.className).not.toContain('glass-latched');
    await alt('KeyR');
    expect(repo.find.conditions.regex).toBe(true);
  });

  it('are the first rows of its Filters menu where it is narrow, which latch Filters while on', async () => {
    show(FindWindow, { projectId: ATLAS, repo, narrow: true });
    await settle();
    // One row: nothing under the field, nothing of them in it.
    expect(all('[data-find-window] > div')).toHaveLength(1);
    expect(all('[data-find-window] [data-find-toggle]')).toHaveLength(0);
    const filters = $('[data-find-filters-button]');
    expect(filters.getAttribute('aria-pressed')).toBeNull();
    await click('[data-find-filters-button]');
    const rows = all('[data-find-filters] button').map((b) => b.dataset.findToggle ?? b.dataset.findChip);
    expect(rows.slice(0, 3)).toEqual(['case', 'regex', 'author']);
    await click('[data-find-filters] [data-find-toggle="case"]');
    expect(repo.find.conditions.cased).toBe(true);
    expect($('[data-find-filters] [data-find-toggle="case"]').getAttribute('aria-pressed')).toBe('true');
    expect([filters.getAttribute('aria-pressed'), filters.getAttribute('aria-label')]).toEqual([
      'true',
      'Filters: Match case',
    ]);
    expect(filters.className).toContain('glass-toggled');
    // Alt+R in the menu switches .* as in the field.
    await alt('KeyR', $('[data-find-filters] [data-find-toggle="case"]'));
    expect(repo.find.conditions.regex).toBe(true);
    expect(filters.getAttribute('aria-label')).toBe('Filters: Match case · Regular expression');
  });
});
