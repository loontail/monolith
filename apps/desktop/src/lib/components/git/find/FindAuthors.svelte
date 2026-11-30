<script lang="ts">
  // The authors in the Find window: the chosen ones first, then those with the most commits under
  // the other conditions, each with that count; a few, and the rest on request. Any of the chosen.
  import { Checkbox, Pressable } from '$lib/components/ui';
  import { ChevronDown } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import AuthorMark from '../../git-profiles/AuthorMark.svelte';
  import { figure } from './words';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  /** Shown before the rest is asked for. */
  const FEW = 3;

  let find = $derived(repo.find);
  let chosen = $derived(find.conditions.authors);
  let all = $state(false);
  let rows = $derived.by(() => {
    const counted = find.authors;
    const keys = new Set(chosen.map((a) => a.key));
    const first = chosen.map((a) => {
      const known = counted.find((c) => c.key === a.key);
      return { key: a.key, name: known?.name ?? a.name, email: known?.email ?? '', count: known?.count ?? 0 };
    });
    return [...first, ...counted.filter((c) => !keys.has(c.key))];
  });
  let shown = $derived(all ? rows : rows.slice(0, Math.max(FEW, chosen.length)));

  function toggle(row: { key: string; name: string }, on: boolean) {
    const without = chosen.filter((a) => a.key !== row.key);
    find.set({ authors: on ? [...without, { key: row.key, name: row.name }] : without });
  }
</script>

<div class="grid gap-px" role="group" aria-label={t('git.find.authors')} data-find-authors>
  {#each shown as row (row.key)}
    {@const on = chosen.some((a) => a.key === row.key)}
    <div class="flex h-7 items-center gap-2" data-find-author={row.key}>
      <Checkbox
        size="sm"
        label={visibleText(row.name || row.email)}
        checked={on}
        onchange={(next) => toggle(row, next)}
        class="min-w-0 flex-1"
      >
        <span class="flex min-w-0 items-center gap-2">
          <AuthorMark name={row.name} email={row.email} bare />
          <span class="min-w-0 truncate">{visibleText(row.name || row.email)}</span>
        </span>
      </Checkbox>
      <span class="shrink-0 text-label text-muted tabular-nums">{figure(row.count)}</span>
    </div>
  {/each}
  {#if rows.length > shown.length || all}
    <Pressable
      class="flex h-7 items-center gap-2 rounded-sm px-0.5 text-left text-label text-muted over:text-fg"
      aria-expanded={all}
      onclick={() => (all = !all)}
    >
      <ChevronDown size={12} class={['shrink-0', all && 'rotate-180']} />
      {all ? t('git.find.fewer') : t('git.find.more', { n: rows.length - shown.length })}
    </Pressable>
  {/if}
</div>
