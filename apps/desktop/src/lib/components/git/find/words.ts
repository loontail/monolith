// What Find says of its conditions: a time, the chip's summary, the count of what is kept.

import { oneDay, type Conditions, type When } from '$lib/git/find';
import type { FindState } from '$lib/git/find.svelte';
import type { Focus } from '$lib/git/solo';
import { visibleText } from '$lib/cards/visibleText';
import { i18n } from '$lib/i18n/index.svelte';

const t = i18n.t;
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

/** "Nov 29". */
export const dayWords = (at: number) => day.format(at);

/** A number as the counts say it: "1,284". */
export const figure = (n: number) => n.toLocaleString('en');

/** "Any time", "Today", "Last 7 days", "Nov 3 – Nov 29", "Nov 29". */
export function whenWords(when: When): string {
  switch (when.kind) {
    case 'any':
      return t('git.find.anyTime');
    case 'today':
      return t('git.find.today');
    case 'days':
      return t('git.find.lastDays', { n: when.days });
    case 'range': {
      const one = oneDay(when);
      if (one !== null) return dayWords(one);
      return `${when.from === null ? '…' : dayWords(when.from)} – ${when.to === null ? '…' : dayWords(when.to)}`;
    }
  }
}

const branch = (key: string) => key.replace(/^(?:local|remote) /u, '');

/** "Kim · Last 7 days": every condition that is given, the branches' focus too. */
export function summaryOf(c: Conditions, focus: Focus | null, changes: boolean): string {
  const parts: string[] = [];
  const text = visibleText(c.text.trim());
  if (text !== '' && c.changes && changes) parts.push(t('git.find.inChanges', { text }));
  else if (text !== '' && !c.changes && c.look.length > 0) parts.push(t('git.find.quoted', { text }));
  if (c.authors.length > 0) parts.push(c.authors.map((a) => visibleText(a.name)).join(', '));
  if (c.when.kind !== 'any') parts.push(whenWords(c.when));
  if (c.paths.length > 0)
    parts.push(
      c.paths.length > 1
        ? `${visibleText(c.paths[0] ?? '')} +${c.paths.length - 1}`
        : visibleText(c.paths[0] ?? ''),
    );
  if (c.merges !== 'all') parts.push(t(c.merges === 'only' ? 'git.find.onlyMerges' : 'git.find.noMerges'));
  if (focus) {
    const names = focus.names.map((n) => visibleText(branch(n))).join(', ');
    parts.push(t(focus.mode === 'solo' ? 'git.find.solo' : 'git.find.hiddenBranches', { names }));
  }
  return parts.join(' · ');
}

/** "23 of 1,284", "3 found", "Reading…"; empty when nothing is filtered. */
export function countWords(find: FindState): string {
  const { search } = find;
  if (search) return t('git.find.found', { n: figure(search.hits.length) });
  if (find.lit === null) return '';
  if (find.matched === null) return t('git.find.reading');
  return t('git.find.count', { n: figure(find.count), total: figure(find.total) });
}
