<script lang="ts">
  // Find folded while something filters: what is filtered, how many are kept, the previous and the
  // next of them, open the window again, clear. It does not go while the filter stays. The branches
  // in Solo are said by the strip over the graph, not again here.
  import { Divider, IconButton } from '$lib/components/ui';
  import { ChevronDown, ChevronUp, GripVertical, ListFilter, Maximize2, X } from '$lib/components/ui/icons';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { countWords, summaryOf } from './words';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  let find = $derived(repo.find);
  let what = $derived(summaryOf(find.conditions, null, find.search !== null));
  let count = $derived(countWords(find));
</script>

<div
  class="flex h-9 max-w-full items-center gap-1 rounded-lg border border-line-strong surface-card pr-1 pl-1.5 text-label whitespace-nowrap shadow-pop"
  role="group"
  aria-label={t('git.find.chip', { what })}
  data-find-chip
>
  <span class="grid h-full cursor-grab place-items-center text-faint" data-find-grip aria-hidden="true">
    <GripVertical size={14} />
  </span>
  <ListFilter size={14} class="shrink-0" />
  <span class="min-w-0 truncate font-semibold" data-find-grip>{what}</span>
  {#if count !== ''}
    <Divider vertical />
    <span class="shrink-0 text-muted tabular-nums" role="status" data-find-count>{count}</span>
    <IconButton label={t('git.find.previous')} icon={ChevronUp} size="sm" onclick={() => find.step(-1)} />
    <IconButton label={t('git.find.next')} icon={ChevronDown} size="sm" onclick={() => find.step(1)} />
  {/if}
  <Divider vertical />
  <IconButton
    label={t('git.find.unfold')}
    icon={Maximize2}
    size="sm"
    onclick={() => find.open()}
    data-find-unfold
  />
  <IconButton label={t('git.find.clear')} icon={X} size="sm" onclick={() => find.clear()} data-find-clear />
</div>
