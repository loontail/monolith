<script lang="ts">
  // The times `date:` in Find's field opens at its caret: the rolling ones of the Date chip's menu
  // (Today, Yesterday, the last 7 and 30 days, this year, since the last tag), a day or a number of
  // days as typed after the word ("nov 9", "14"), Any time while a time is set, and Pick days, which
  // opens the chip's own menu with its calendar. What follows the word finds a row by its words; the
  // field has the keys. A row picked sets the time (`onpick`).
  import { PickList, type PickControl } from '@monolith/design-system';
  import { Calendar, Check } from '@monolith/design-system/icons';
  import { matchRanges } from '$lib/chat/composer';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { dayIn, dayOf, MOST_LAST, type When } from '$lib/git/find';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { fieldWords } from './words';

  let {
    repo,
    control,
    query,
    onpick,
    ondays,
  }: {
    repo: RepoState;
    /** Find's field, which has the keys. */
    control: PickControl;
    /** What is typed after the word. */
    query: string;
    /** A time picked. */
    onpick: (when: When) => void;
    /** Pick days: the chip's calendar. */
    ondays: () => void;
  } = $props();
  const t = i18n.t;

  let when = $derived(repo.find.conditions.when);
  let typed = $derived(query.trim());
  let words = $derived(typed.toLowerCase());

  /** The tag made last. */
  let tag = $derived.by(() => {
    let last: { name: string; at: number } | null = null;
    for (const ref of repo.refs?.tags ?? [])
      if (ref.at != null && (!last || ref.at > last.at)) last = { name: ref.name, at: ref.at };
    return last;
  });

  interface Row {
    readonly value: string;
    readonly label: string;
    readonly hint?: string;
    readonly when: When;
    /** It is the time that is set. */
    readonly on: boolean;
  }

  const same = (a: When, b: When) => JSON.stringify(a) === JSON.stringify(b);

  /** The rolling times, found by their words. */
  let rolling = $derived.by(() => {
    const rows: Row[] = [
      { value: 'today', label: t('git.find.today'), when: { kind: 'today' }, on: false },
      { value: 'yesterday', label: t('git.find.yesterday'), when: { kind: 'yesterday' }, on: false },
      {
        value: '7',
        label: t('git.find.lastDays', { n: 7 }),
        when: { kind: 'last', n: 7, span: 'days' },
        on: false,
      },
      {
        value: '30',
        label: t('git.find.lastDays', { n: 30 }),
        when: { kind: 'last', n: 30, span: 'days' },
        on: false,
      },
      { value: 'year', label: t('git.find.thisYear'), when: { kind: 'year' }, on: false },
    ];
    if (tag)
      rows.push({
        value: 'tag',
        label: t('git.find.sinceLastTag'),
        hint: visibleText(tag.name),
        when: { kind: 'tag', name: tag.name, at: tag.at },
        on: false,
      });
    return rows
      .map((r) => ({ ...r, on: same(r.when, when) }))
      .filter((r) => words === '' || r.label.toLowerCase().includes(words));
  });

  /** What is typed as a time of its own: a number of days, or a day. */
  let own = $derived.by((): Row | null => {
    if (/^\d+$/u.test(typed)) {
      const n = Math.min(MOST_LAST, Math.max(1, Number(typed)));
      if (n === 7 || n === 30) return null;
      return {
        value: 'last',
        label: t('git.find.lastDays', { n }),
        when: { kind: 'last', n, span: 'days' },
        on: false,
      };
    }
    const day = dayIn(typed);
    if (day === null || day > dayOf(Date.now())) return null;
    return { value: 'day', label: fieldWords(day), when: { kind: 'range', from: day, to: day }, on: false };
  });

  let rows = $derived([...(own ? [own] : []), ...rolling]);
</script>

{#snippet tick()}<Check size={16} class="text-fg" />{/snippet}

<PickList.Root label={t('git.find.date')} value={query} {control} data-find-dates>
  <PickList.List data-find-dates-list>
    {#if when.kind !== 'any' && words === ''}
      <PickList.Item
        value="any"
        label={t('git.find.anyTime')}
        muted
        onselect={() => onpick({ kind: 'any' })}
      />
    {/if}
    {#each rows as row (row.value)}
      <PickList.Item
        value={row.value}
        label={row.label}
        hint={row.hint}
        match={matchRanges(row.label, typed)}
        right={row.on ? tick : undefined}
        onselect={() => onpick(row.when)}
      />
    {/each}
    <!-- From the panel's one edge to the other, as a menu's line. -->
    <div class="-mx-[calc(var(--space-inset)-1px)] my-1.5 h-px bg-line glass:bg-rim" aria-hidden="true"></div>
    <PickList.Item value="days" label={t('git.find.pickDays')} icon={Calendar} more onselect={ondays} />
  </PickList.List>
</PickList.Root>

<style>
  /* The list takes the panel's padding into its box, as a menu's own scroller does: its line goes
     through it to the panel's border, and widens nothing that scrolls. */
  :global([data-find-dates-list]) {
    margin-inline: calc(var(--space-inset) * -1);
    padding-inline: var(--space-inset);
  }
</style>
