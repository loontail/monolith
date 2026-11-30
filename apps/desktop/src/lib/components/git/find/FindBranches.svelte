<script lang="ts">
  // The branches in the Find window: Solo, the same state as the branch menus' and the strip over
  // the graph. A checked branch is in Solo; none checked, every branch counts.
  import { Checkbox, Pressable } from '$lib/components/ui';
  import { ChevronDown } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { localKey } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { soloOf, withoutOf } from '$lib/git/solo';
  import { i18n } from '$lib/i18n/index.svelte';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  const FEW = 5;

  let all = $state(false);
  let solo = $derived(repo.focus?.mode === 'solo' ? repo.focus.names : []);
  let rows = $derived.by(() => {
    const locals = (repo.refs?.locals ?? []).map((b) => ({ key: localKey(b.name), name: b.name }));
    const known = new Set(locals.map((l) => l.key));
    // A remote branch in Solo is listed too.
    const others = solo
      .filter((k) => !known.has(k))
      .map((k) => ({ key: k, name: k.replace(/^remote /u, '') }));
    const picked = [...locals, ...others];
    return [...picked.filter((r) => solo.includes(r.key)), ...picked.filter((r) => !solo.includes(r.key))];
  });
  let shown = $derived(all ? rows : rows.slice(0, Math.max(FEW, solo.length)));

  function toggle(key: string, on: boolean) {
    repo.focus = on ? soloOf(repo.focus, key, repo.focus?.mode === 'solo') : withoutOf(repo.focus, key);
  }
</script>

<div class="grid gap-px" role="group" aria-label={t('git.find.branches')} data-find-branches>
  {#each shown as row (row.key)}
    <div class="flex h-7 items-center">
      <Checkbox
        size="sm"
        label={visibleText(row.name)}
        checked={solo.includes(row.key)}
        onchange={(on) => toggle(row.key, on)}
        class="min-w-0"
        data-find-branch={row.key}
      >
        <span class="min-w-0 truncate">{visibleText(row.name)}</span>
      </Checkbox>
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
