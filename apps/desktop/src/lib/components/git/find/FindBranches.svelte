<script lang="ts">
  // The branches of Find: Solo, the same state as the branch menus'. Every local and remote branch,
  // those in Solo first, then HEAD's. A checked branch is in Solo; none checked, every branch counts.
  // Checked while some are hidden, it alone is in Solo. As the Branch chip's menu a field of its own
  // finds one; opened by `branch:` in Find's field (`control`) that field has the keys and what
  // follows the word finds one, and a row picked is `onpick`'s.
  import { PickList, type PickControl } from '@monolith/design-system';
  import { Branch, Cloud, FolderGit2 } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { matchRanges } from '$lib/chat/composer';
  import { localKey } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { soloOf, withoutOf } from '$lib/git/solo';
  import { i18n } from '$lib/i18n/index.svelte';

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
    /** With `control`: a row picked, after it turned on or off. */
    onpick?: () => void;
  } = $props();
  const t = i18n.t;

  let own = $state('');
  let typed = $derived(control ? (given ?? '') : own);
  let query = $derived(typed.trim().toLowerCase());
  let solo = $derived(repo.focus?.mode === 'solo' ? repo.focus.names : []);

  let rows = $derived.by(() => {
    const refs = repo.refs;
    const locals = (refs?.locals ?? []).map((b) => ({
      key: localKey(b.name),
      name: b.name,
      icon: b.worktree ? FolderGit2 : Branch,
      current: b.current,
    }));
    const remotes = (refs?.remotes ?? []).flatMap((group) =>
      group.branches.map((b) => ({
        key: `remote ${group.name}/${b.name}`,
        name: `${group.name}/${b.name}`,
        icon: Cloud,
        current: false,
      })),
    );
    const all = [...locals, ...remotes];
    // A branch in Solo that is not read any more is still listed, to take it out.
    const known = new Set(all.map((r) => r.key));
    const gone = solo
      .filter((k) => !known.has(k))
      .map((k) => ({ key: k, name: k.replace(/^(?:local|remote) /u, ''), icon: Branch, current: false }));
    const order = (r: { key: string; current: boolean }) => (solo.includes(r.key) ? 0 : r.current ? 1 : 2);
    return [...gone, ...all].sort((a, b) => order(a) - order(b));
  });
  let shown = $derived(query === '' ? rows : rows.filter((r) => r.name.toLowerCase().includes(query)));

  function toggle(key: string) {
    repo.focus = solo.includes(key) ? withoutOf(repo.focus, key) : soloOf(repo.focus, key, solo.length > 0);
    onpick?.();
  }
</script>

<PickList.Root
  label={t('git.find.branch')}
  bind:value={() => typed, (text) => (own = text)}
  {control}
  data-find-branches
>
  {#if !control}<PickList.Field placeholder={t('git.find.findBranch')} />{/if}
  <PickList.List>
    {#each shown as row (row.key)}
      <PickList.Item
        value={row.key}
        label={visibleText(row.name)}
        match={matchRanges(row.name, typed.trim())}
        checked={solo.includes(row.key)}
        onselect={() => toggle(row.key)}
      >
        {#snippet right()}<row.icon size={14} />{/snippet}
      </PickList.Item>
    {/each}
    {#if shown.length === 0}
      <PickList.Empty text={t('git.find.noBranches')} shown />
    {/if}
  </PickList.List>
</PickList.Root>
