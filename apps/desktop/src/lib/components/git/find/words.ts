// What Find says of its conditions: a time, a chip's value, the summary, where the selected commit
// is among those kept.

import { oneDay, type Conditions, type When } from '$lib/git/find';
import type { FindState } from '$lib/git/find.svelte';
import type { Focus } from '$lib/git/solo';
import { visibleText } from '$lib/cards/visibleText';
import { i18n } from '$lib/i18n/index.svelte';

const t = i18n.t;
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dayOfYear = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/** "Nov 29". */
export const dayWords = (at: number) => day.format(at);

/** "Nov 29" this year, "Nov 29, 2024" before. */
export const dateWords = (at: number, now = Date.now()) =>
  new Date(at).getFullYear() === new Date(now).getFullYear() ? day.format(at) : dayOfYear.format(at);

/** A number as the counts say it: "1,284". */
export const figure = (n: number) => n.toLocaleString('en');

/** "Nov 3 – Nov 29", "Nov 29", "Nov 3 – …". */
function rangeWords(when: Extract<When, { kind: 'range' }>): string {
  const one = oneDay(when);
  if (one !== null) return dateWords(one);
  return `${when.from === null ? '…' : dateWords(when.from)} – ${when.to === null ? '…' : dateWords(when.to)}`;
}

/** "Any time", "Today", "Last 7 days", "Nov 3 – Nov 29", "Nov 29", "Since v0.4.0". */
export function whenWords(when: When): string {
  switch (when.kind) {
    case 'any':
      return t('git.find.anyTime');
    case 'today':
      return t('git.find.today');
    case 'days':
      return t('git.find.lastDays', { n: when.days });
    case 'range':
      return rangeWords(when);
    case 'tag':
      return t('git.find.sinceTag', { tag: visibleText(when.name) });
  }
}

/** A time as its chip says it: "Today", "7 days", "Nov 3 – Nov 29", "since v0.4.0". */
export function whenChip(when: When): string {
  if (when.kind === 'days') return t('git.find.days', { n: when.days });
  return whenWords(when);
}

/** "Kim", "Kim +2": the first of some names and how many more. */
export function namesWords(names: readonly string[]): string {
  const [first = ''] = names;
  return names.length > 1 ? `${visibleText(first)} +${names.length - 1}` : visibleText(first);
}

const branch = (key: string) => key.replace(/^(?:local|remote) /u, '');

/** The branches' chip: those in Solo, or all but the hidden ones. */
export function branchWords(focus: Focus): string {
  const names = namesWords(focus.names.map(branch));
  return focus.mode === 'solo' ? names : t('git.find.allBut', { names });
}

/** "Kim · Last 7 days": every condition that is given, the branches' focus too. */
export function summaryOf(c: Conditions, focus: Focus | null, changes: boolean): string {
  const parts: string[] = [];
  const text = visibleText(c.text.trim());
  if (text !== '' && c.changes && changes) parts.push(t('git.find.inChanges', { text }));
  else if (text !== '' && !c.changes) parts.push(t('git.find.quoted', { text }));
  if (c.authors.length > 0) parts.push(c.authors.map((a) => visibleText(a.name)).join(', '));
  if (c.when.kind !== 'any') parts.push(whenWords(c.when));
  if (c.paths.length > 0) parts.push(namesWords(c.paths));
  if (c.merges !== 'all') parts.push(t(c.merges === 'only' ? 'git.find.onlyMerges' : 'git.find.noMerges'));
  if (focus) {
    const names = focus.names.map((n) => visibleText(branch(n))).join(', ');
    parts.push(t(focus.mode === 'solo' ? 'git.find.solo' : 'git.find.hiddenBranches', { names }));
  }
  return parts.join(' · ');
}

/**
 * "2 of 5": the selected commit's place among those kept; "5 found" while it is none of them; "No
 * matches"; "Reading…"; empty when Find filters nothing.
 */
export function countWords(find: FindState, selected: string | null): string {
  const { search } = find;
  if (find.lit === null) return '';
  if (!search && find.matched === null) return t('git.find.reading');
  const n = search ? search.hits.length : find.count;
  if (n === 0) return search?.running ? '' : t('git.find.none');
  const at = selected === null ? 0 : find.placeOf(selected);
  return at > 0
    ? t('git.find.count', { n: figure(at), total: figure(n) })
    : t('git.find.found', { n: figure(n) });
}
