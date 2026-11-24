<script lang="ts">
  // One change in the review (W4-03): its rows with the old and new line numbers, as the CLI's
  // patch numbers them, and Keep and Revert. Text only; hidden characters show as tokens.
  import { patchRows } from '$lib/chat/cards';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import type { Decision, ReviewChange } from '$lib/workspace/review';
  import type { ReviewError } from '$lib/workspace/review.svelte';
  import VisibleText from '../cards/VisibleText.svelte';

  let {
    change,
    decision,
    error,
    busy,
    canRevert,
    onkeep,
    onrevert,
  }: {
    change: ReviewChange;
    decision: Decision | null;
    error: ReviewError | undefined;
    busy: boolean;
    canRevert: boolean;
    onkeep: () => void;
    onrevert: () => void;
  } = $props();
  const t = i18n.t;

  /** Rows shown before "Show all". */
  const CAP = 300;
  let all = $state(false);
  let rows = $derived(change.hunk ? patchRows([change.hunk]).filter((r) => r.kind !== 'hunk') : []);
  let shown = $derived(all ? rows : rows.slice(0, CAP));
  let header = $derived.by(() => {
    const h = change.hunk;
    if (!h || change.anywhere) return '';
    return change.kind === 'created'
      ? t('review.created')
      : `@@ −${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`;
  });
  let width = $derived(
    Math.max(3, String(Math.max(change.hunk ? change.hunk.newStart + change.hunk.newLines : 1, 1)).length),
  );
</script>

<div
  class={cn('border-t border-border first:border-t-0', decision && 'opacity-60')}
  data-review-hunk={change.id}
  data-review-state={decision ?? 'waiting'}
>
  <div class="flex h-7 items-center gap-2 bg-hover/60 px-3 text-[11.5px] text-faint">
    <span class="min-w-0 flex-1 truncate font-mono">{header}</span>
    {#if error}
      <span class="min-w-0 truncate text-state-attention" role="status" data-review-error={error}>
        {t(`review.error.${error}`)}
      </span>
    {/if}
    {#if decision}
      <span class={cn('shrink-0', decision === 'reverted' ? 'text-state-error' : 'text-state-done')}>
        {t(decision === 'kept' ? 'review.kept' : 'review.reverted')}
      </span>
    {:else}
      <button
        type="button"
        class="h-5 shrink-0 rounded border border-border-strong px-2 text-foreground hover:bg-background"
        data-review-keep
        onclick={onkeep}
      >
        {t('review.keep')}
      </button>
      {#if change.kind !== 'opaque'}
        <button
          type="button"
          class="h-5 shrink-0 rounded border border-border-strong px-2 text-foreground hover:bg-background disabled:opacity-50"
          disabled={busy || !canRevert}
          title={canRevert ? undefined : t('review.error.dirty')}
          data-review-revert
          onclick={onrevert}
        >
          {t(change.kind === 'created' ? 'review.revertCreated' : 'review.revert')}
        </button>
      {/if}
    {/if}
  </div>
  {#if rows.length === 0}
    <p class="px-3 py-2 text-[12px] text-faint">{t('review.onlyMark')}</p>
  {:else}
    <div class="overflow-x-auto py-1 font-mono text-[12px] leading-[1.55] select-text">
      {#each shown as row, r (r)}
        <div
          class={cn(
            'flex w-max min-w-full',
            row.kind === 'add' && 'bg-state-done/[0.09]',
            row.kind === 'del' && 'bg-state-error/[0.09]',
          )}
        >
          {#if !change.anywhere}
            <span
              class="shrink-0 pl-2 text-right text-faint tabular-nums select-none"
              style:width="{width + 1}ch"
            >
              {row.old ?? ''}
            </span>
            <span
              class="shrink-0 pr-2 text-right text-faint tabular-nums select-none"
              style:width="{width + 2}ch"
            >
              {row.new ?? ''}
            </span>
          {/if}
          <span
            class={cn(
              'w-4 shrink-0 pl-1 select-none',
              row.kind === 'add' ? 'text-state-done' : row.kind === 'del' ? 'text-state-error' : 'text-faint',
            )}
          >
            {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}
          </span>
          <span class="pr-4 whitespace-pre text-body"><VisibleText text={row.text} /></span>
        </div>
      {/each}
      {#if rows.length > CAP}
        <button
          type="button"
          class="px-3 pt-1 text-[11.5px] text-muted-foreground hover:text-foreground"
          onclick={() => (all = !all)}
        >
          {all ? t('tool.showLess') : t('toolCard.patch.all', { count: rows.length })}
        </button>
      {/if}
    </div>
  {/if}
</div>
