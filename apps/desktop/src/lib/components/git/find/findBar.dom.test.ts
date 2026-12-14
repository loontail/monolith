// Find's row in a DOM, over the dev mocks' atlas: under its empty field the list of what narrows,
// whose rows type their words; a word's list at it, picked by the keys, the word gone and a chip in
// its place; the words looked for without the filters' words; Backspace at the field's start, a
// chip's ×; Esc the list first, then Find; Aa and .* in the field and by Alt+C and Alt+R; where the
// head is narrow one chip with the number of the filters, Aa, .* and Only matches in the list.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { scopeOf } from '$lib/git/solo';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import BarOf from './FindBar.svelte';

const FindBar = BarOf as unknown as Component<Record<string, unknown>>;

let repo: RepoState;

const field = () => $('input[data-find-text]') as HTMLInputElement;
const list = () => document.querySelector<HTMLElement>('[data-find-list]')?.dataset.findList ?? null;
const rows = () => all('[data-find-list] [data-pick-row]').map((r) => r.dataset.value);
const chips = () => all('button[data-find-chip]').map((b) => b.getAttribute('aria-label'));

/** Words typed into the field, the caret at their end. */
async function type(text: string) {
  const input = field();
  input.focus();
  input.value = text;
  input.setSelectionRange(text.length, text.length);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

/** Alt and a letter, as the keys press it, on what has the focus. */
async function alt(code: 'KeyC' | 'KeyR') {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { code, altKey: true, bubbles: true, cancelable: true }),
  );
  await settle();
}

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  await repo.needRefs();
  const refs = repo.refs;
  if (!refs) throw new Error('no refs');
  repo.find.open();
  repo.find.follow(scopeOf(null, refs.tips, refs.locals, repo.graph.head));
  for (let i = 0; i < 20 && repo.find.authors.length === 0; i++) await settle();
});
afterEach(async () => {
  repo.find.hide = false;
  repo.find.close();
  await cleanup();
});

describe("Find's row", () => {
  it('has under its empty field what narrows, whose rows type their words in', async () => {
    show(FindBar, { projectId: ATLAS, repo, narrow: false });
    await settle();
    expect(document.activeElement).toBe(field());
    expect(field().getAttribute('role')).toBe('combobox');
    expect(list()).toBe('hint');
    expect(rows()).toEqual(['author', 'date', 'branch', 'only']);
    // No row is lit until an arrow asks: Enter is the field's.
    expect(all('[data-find-list] [aria-selected="true"]')).toHaveLength(0);
    await click('[data-find-list] [data-pick-row][data-value="author"]');
    expect(field().value).toBe('author:');
    expect(list()).toBe('author');
    // The authors with their counts, Me under them; nothing is looked for yet.
    expect(rows()).toContain('k.kim@work.example');
    expect(repo.find.conditions.text).toBe('');
  });

  it('picks from a word’s list by the keys: the word goes, a chip stands for it', async () => {
    show(FindBar, { projectId: ATLAS, repo, narrow: false });
    await settle();
    await type('resize author:ki');
    expect(repo.find.conditions.text).toBe('resize');
    expect(list()).toBe('author');
    expect(rows()[0]).toBe('k.kim@work.example');
    expect(field().getAttribute('aria-activedescendant')).toBe(
      $('[data-find-list] [data-pick-row][data-value="k.kim@work.example"]').id,
    );
    await press('Enter');
    expect(repo.find.conditions.authors.map((a) => a.name)).toEqual(['Kim']);
    expect(field().value).toBe('resize ');
    expect(chips()).toEqual(['Author: Kim']);
    expect(list()).toBeNull();
    // A time by its word, and Tab picks as Enter does.
    await type('date:7');
    expect(list()).toBe('date');
    expect(rows()[0]).toBe('7');
    await press('Tab');
    expect(repo.find.conditions.when).toEqual({ kind: 'last', n: 7, span: 'days' });
    expect(chips()).toEqual(['Author: Kim', 'Date: 7 days']);
    // `@` is an author's word too.
    await type('@sa');
    expect(list()).toBe('author');
    expect(rows()[0]).toBe('sam@home.example');
  });

  it('takes a chip out by its ×, and the last one by Backspace at the field’s start', async () => {
    show(FindBar, { projectId: ATLAS, repo, narrow: false });
    repo.find.byAuthor('Kim', 'k.kim@work.example');
    repo.find.set({ when: { kind: 'today' } });
    await settle();
    expect(chips()).toEqual(['Author: Kim', 'Date: Today']);
    field().focus();
    field().setSelectionRange(0, 0);
    await press('Backspace');
    expect(chips()).toEqual(['Author: Kim']);
    await click('[data-find-chip-clear="author"]');
    expect(repo.find.conditions.authors).toEqual([]);
    expect(chips()).toEqual([]);
    expect(document.activeElement).toBe(field());
  });

  it('closes its list on Esc first, then Find with everything it filters by', async () => {
    show(FindBar, { projectId: ATLAS, repo, narrow: false });
    await settle();
    await type('branch:');
    expect(list()).toBe('branch');
    await press('Escape');
    expect(list()).toBeNull();
    expect(repo.find.shown).toBe(true);
    // The same word again stays closed; another opens its list.
    await type('branch:t');
    expect(list()).toBe('branch');
    await press('Escape');
    await press('Escape');
    expect(repo.find.shown).toBe(false);
    expect(repo.find.conditions.text).toBe('');
  });

  it('switches Aa and .* in its field, by a click and by Alt+C and Alt+R', async () => {
    show(FindBar, { projectId: ATLAS, repo, narrow: false });
    await settle();
    const toggles = all('[data-find-bar] [data-field-toggle]');
    expect(toggles.map((t) => t.dataset.findToggle)).toEqual(['case', 'regex']);
    field().focus();
    await alt('KeyC');
    expect([repo.find.conditions.cased, toggles[0]?.getAttribute('aria-pressed')]).toEqual([true, 'true']);
    expect(toggles[0]?.className).toContain('glass-toggled');
    await alt('KeyR');
    expect(repo.find.conditions.regex).toBe(true);
    await click('[data-find-only]');
    expect([repo.find.hide, $('[data-find-only]').getAttribute('aria-pressed')]).toEqual([true, 'true']);
  });

  it('folds its chips into one with their number where it is narrow, Aa, .* and Only matches in its list', async () => {
    show(FindBar, { projectId: ATLAS, repo, narrow: true });
    repo.find.byAuthor('Kim', 'k.kim@work.example');
    repo.find.set({ when: { kind: 'today' } });
    await settle();
    expect(all('button[data-find-chip]')).toHaveLength(0);
    expect(all('[data-find-bar] [data-field-toggle], [data-find-only]')).toHaveLength(0);
    const folded = $('[data-find-folded]');
    expect([folded.textContent?.trim(), folded.getAttribute('aria-label')]).toEqual([
      '2',
      'Filters: Kim · Today',
    ]);
    await press('Escape');
    await click(folded);
    expect(list()).toBe('hint');
    expect(rows()).toEqual(['author', 'date', 'branch', 'case', 'regex', 'only', 'clear']);
    // The rows say what is set; Aa is a switch here, the list staying.
    expect($('[data-find-list] [data-value="author"]').textContent).toContain('Kim');
    for (let i = 0; i < 4; i++) await press('ArrowDown');
    await press('Enter');
    expect(repo.find.conditions.cased).toBe(true);
    expect($('[data-find-list] [data-value="case"]').getAttribute('aria-checked')).toBe('true');
    await click('[data-find-list] [data-pick-row][data-value="clear"]');
    expect([repo.find.conditions.authors, repo.find.conditions.when]).toEqual([[], { kind: 'any' }]);
  });
});
