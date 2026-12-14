<script lang="ts">
  // What Find's field can be narrowed by, under it while it is empty (or asked for by ↓, or by the
  // chip of the filters in a narrow head): Author, Date and Branch, each with the word that sets it
  // ("author:"), which a row picked types into the field, so that its list opens at the caret; then
  // Only matches, a switch. Where the head is narrow its chips, Aa and .* are not in it: the rows say
  // what Author, Date and Branch are set to, Aa and .* are switches here, and Clear filters takes
  // every filter out. The field has the keys: ↓ and ↑ go into the rows, Enter or Tab picks one.
  import { PickList, type PickControl } from '@monolith/design-system';
  import {
    Branch,
    Calendar,
    CaseSensitive,
    Eraser,
    EyeOff,
    Regex,
    User,
  } from '@monolith/design-system/icons';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { wordOf, type Qualifier } from './query';
  import { branchWords, namesWords, whenChip } from './words';

  let {
    repo,
    control,
    narrow = false,
    onword,
    onclear,
  }: {
    repo: RepoState;
    /** Find's field, which has the keys. */
    control: PickControl;
    /** The head has no room for the chips, Aa and .*: they are here. */
    narrow?: boolean;
    /** A filter's row picked: its word goes into the field. */
    onword: (kind: Qualifier) => void;
    /** Clear filters. */
    onclear: () => void;
  } = $props();
  const t = i18n.t;

  let find = $derived(repo.find);
  let c = $derived(find.conditions);

  let filters = $derived([
    {
      kind: 'author' as const,
      icon: User,
      label: t('git.find.author'),
      value: namesWords(c.authors.map((a) => a.name)),
    },
    {
      kind: 'date' as const,
      icon: Calendar,
      label: t('git.find.date'),
      value: c.when.kind === 'any' ? '' : whenChip(c.when),
    },
    {
      kind: 'branch' as const,
      icon: Branch,
      label: t('git.find.branch'),
      value: repo.focus ? branchWords(repo.focus) : '',
    },
  ]);
  let set = $derived(filters.some((f) => f.value !== ''));
</script>

<!-- From the panel's one edge to the other, as a menu's line. -->
{#snippet line()}
  <div class="-mx-[calc(var(--space-inset)-1px)] my-1.5 h-px bg-line glass:bg-rim" aria-hidden="true"></div>
{/snippet}

<PickList.Root label={t('git.find.filters')} {control} data-find-hint>
  <PickList.List max={null} data-find-hint-list>
    {#each filters as filter (filter.kind)}
      {@const value = narrow ? filter.value : ''}
      <PickList.Item
        value={filter.kind}
        label={filter.label}
        icon={filter.icon}
        right={value === '' ? word : undefined}
        detail={value === '' ? undefined : value}
        more
        onselect={() => onword(filter.kind)}
      />
      {#snippet word()}<span class="font-mono text-code text-faint">{wordOf(filter.kind)}</span>{/snippet}
    {/each}
    {@render line()}
    {#if narrow}
      <PickList.Item
        value="case"
        label={t('git.find.case')}
        icon={CaseSensitive}
        on={c.cased}
        onselect={() => find.set({ cased: !c.cased })}
      />
      <PickList.Item
        value="regex"
        label={t('git.find.regex')}
        icon={Regex}
        on={c.regex}
        onselect={() => find.set({ regex: !c.regex })}
      />
    {/if}
    <PickList.Item
      value="only"
      label={t('git.find.only')}
      icon={EyeOff}
      on={find.hide}
      onselect={() => (find.hide = !find.hide)}
    />
    {#if narrow && set}
      {@render line()}
      <PickList.Item value="clear" label={t('git.find.clearFilters')} icon={Eraser} onselect={onclear} />
    {/if}
  </PickList.List>
</PickList.Root>

<style>
  /* The list takes the panel's padding into its box, as a menu's own scroller does: its lines go
     through it to the panel's border, and widen nothing that scrolls. */
  :global([data-find-hint-list]) {
    margin-inline: calc(var(--space-inset) * -1);
    padding-inline: var(--space-inset);
  }
</style>
