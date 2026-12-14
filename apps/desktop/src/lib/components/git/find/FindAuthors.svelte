<script lang="ts">
  // The authors of Find: the chosen ones first, then those with the most commits under the other
  // conditions, each with that count; any of the chosen counts. Under them Me: who commits in this
  // checkout, by the Git profile, past a line that runs from the panel's one edge to the other, as a
  // menu's does. As the Author chip's menu it has a field of its own that finds one by name or
  // address, and a row picked turns on or off; opened by `author:` in Find's field (`control`) that
  // field has the keys and what follows the word finds one, and a row picked is `onpick`'s.
  import { PickList, type PickControl } from '@monolith/design-system';
  import { User } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { matchRanges } from '$lib/chat/composer';
  import { gitProfiles } from '$lib/git-profiles';
  import { authorKey } from '$lib/git/find';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import AuthorMark from '../../git-profiles/AuthorMark.svelte';
  import { figure } from './words';

  let {
    repo,
    control,
    query: given,
    onpick,
  }: {
    repo: RepoState;
    /** Find's field, which has the keys. */
    control?: PickControl;
    /** With `control`: what is typed after the word. */
    query?: string;
    /** With `control`: a row picked. */
    onpick?: (author: { key: string; name: string }) => void;
  } = $props();
  const t = i18n.t;

  const ME = '\u0000me';

  let find = $derived(repo.find);
  let chosen = $derived(find.conditions.authors);
  let own = $state('');
  let typed = $derived(control ? (given ?? '') : own);
  let query = $derived(typed.trim().toLowerCase());

  let rows = $derived.by(() => {
    const counted = find.authors;
    const keys = new Set(chosen.map((a) => a.key));
    const first = chosen.map((a) => {
      const known = counted.find((c) => c.key === a.key);
      return { key: a.key, name: known?.name ?? a.name, email: known?.email ?? '', count: known?.count ?? 0 };
    });
    return [...first, ...counted.filter((c) => !keys.has(c.key))];
  });
  let shown = $derived(
    query === ''
      ? rows
      : rows.filter((r) => r.name.toLowerCase().includes(query) || r.email.toLowerCase().includes(query)),
  );

  /** Who commits here, where a profile or git says so. */
  let me = $derived.by(() => {
    const identity = gitProfiles.identityOf(repo);
    if (!identity || identity.source === 'none' || (identity.email === '' && identity.name === ''))
      return null;
    const profile = gitProfiles.view(identity.profileId)?.label ?? '';
    return {
      key: authorKey(identity.name, identity.email),
      name: identity.name || identity.email,
      label: profile === '' ? t('git.find.me') : t('git.find.meAs', { profile: visibleText(profile) }),
    };
  });

  function toggle(row: { key: string; name: string }) {
    if (onpick) return onpick({ key: row.key, name: row.name });
    const on = chosen.some((a) => a.key === row.key);
    const without = chosen.filter((a) => a.key !== row.key);
    find.set({ authors: on ? without : [...without, { key: row.key, name: row.name }] });
  }
</script>

<PickList.Root
  label={t('git.find.author')}
  bind:value={() => typed, (text) => (own = text)}
  {control}
  data-find-authors
>
  {#if !control}<PickList.Field placeholder={t('git.find.findAuthor')} />{/if}
  <PickList.List data-find-authors-list>
    {#each shown as row (row.key)}
      <PickList.Item
        value={row.key}
        label={visibleText(row.name || row.email)}
        match={matchRanges(row.name || row.email, typed.trim())}
        checked={chosen.some((a) => a.key === row.key)}
        onselect={() => toggle(row)}
      >
        {#snippet leading()}<AuthorMark name={row.name} email={row.email} bare />{/snippet}
        {#snippet right()}<span class="tabular-nums">{figure(row.count)}</span>{/snippet}
      </PickList.Item>
    {/each}
    {#if shown.length === 0}
      <PickList.Empty text={t('git.find.noAuthors')} shown />
    {/if}
    {#if me && query === ''}
      {@const self = me}
      <div
        class="-mx-[calc(var(--space-inset)-1px)] my-1.5 h-px bg-line glass:bg-rim"
        aria-hidden="true"
        data-find-me-line
      ></div>
      <!-- Its icon in a slot as wide as the avatars above it: its words start where their names do. -->
      <PickList.Item
        value={ME}
        label={self.label}
        muted
        checked={chosen.some((a) => a.key === self.key)}
        onselect={() => toggle(self)}
      >
        {#snippet leading()}<span class="grid size-5 place-items-center"><User size={16} /></span>{/snippet}
      </PickList.Item>
    {/if}
  </PickList.List>
</PickList.Root>

<style>
  /* The list takes the panel's padding into its box, as a menu's own scroller does: the line over Me
     goes through it to the panel's border, and widens nothing that scrolls. */
  :global([data-find-authors-list]) {
    margin-inline: calc(var(--space-inset) * -1);
    padding-inline: var(--space-inset);
  }
</style>
