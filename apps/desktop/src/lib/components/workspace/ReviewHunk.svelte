<script lang="ts">
  // One change in the review (W4-03): its rows with the old and new line numbers, as the CLI's
  // patch numbers them, and Keep and Revert. A row takes a comment, which waits for the draft.
  // Text only; hidden characters show as tokens.
  import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus';
  import { patchRows } from '$lib/chat/cards';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import type { Decision, ReviewChange } from '$lib/workspace/review';
  import type { PendingComment, ReviewError } from '$lib/workspace/review.svelte';
  import VisibleText from '../cards/VisibleText.svelte';

  let {
    change,
    decision,
    error,
    busy,
    canRevert,
    comments,
    path,
    onkeep,
    onrevert,
    oncomment,
  }: {
    change: ReviewChange;
    decision: Decision | null;
    error: ReviewError | undefined;
    busy: boolean;
    canRevert: boolean;
    /** This change's comments that wait. */
    comments: readonly PendingComment[];
    path: string;
    onkeep: () => void;
    onrevert: () => void;
    oncomment: (c: PendingComment) => void;
  } = $props();
  const t = i18n.t;

  /** Rows shown before "Show all". */
  const CAP = 300;
  let all = $state(false);
  /** The row being commented, and its text. */
  let editing = $state<number | null>(null);
  let words = $state('');

  function write(row: number): void {
    editing = row;
    words = comments.find((c) => c.row === row)?.comment ?? '';
  }

  function save(row: number, line: number | null, text: string): void {
    oncomment({ changeId: change.id, row, path, line: change.anywhere ? null : line, text, comment: words });
    editing = null;
  }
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
  class={cn('border-t border-line first:border-t-0', decision && 'opacity-60')}
  data-review-hunk={change.id}
  data-review-state={decision ?? 'waiting'}
>
  <div class="flex h-7 items-center gap-2 bg-hover/60 px-3 text-caption text-faint">
    <span class="min-w-0 flex-1 truncate font-mono">{header}</span>
    {#if error}
      <span class="min-w-0 truncate text-attention" role="status" data-review-error={error}>
        {t(`review.error.${error}`)}
      </span>
    {/if}
    {#if decision}
      <span class={cn('shrink-0', decision === 'reverted' ? 'text-error' : 'text-ok')}>
        {t(decision === 'kept' ? 'review.kept' : 'review.reverted')}
      </span>
    {:else}
      <button
        type="button"
        class="h-5 shrink-0 rounded-xs border border-line-strong px-2 text-fg hover:bg-ground"
        data-review-keep
        onclick={onkeep}
      >
        {t('review.keep')}
      </button>
      {#if change.kind !== 'opaque'}
        <button
          type="button"
          class="h-5 shrink-0 rounded-xs border border-line-strong px-2 text-fg hover:bg-ground disabled:opacity-50"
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
    <p class="px-3 py-2 text-caption text-faint">{t('review.onlyMark')}</p>
  {:else}
    <div class="overflow-x-auto py-1 font-mono text-code select-text">
      {#each shown as row, r (r)}
        <div
          class={cn(
            'group flex w-max min-w-full',
            row.kind === 'add' && 'bg-diff-add',
            row.kind === 'del' && 'bg-diff-del',
          )}
        >
          {#if !change.anywhere}
            <span
              class={cn(
                'shrink-0 pl-2 text-right tabular-nums select-none',
                row.kind === 'context' ? 'text-faint' : 'text-muted',
              )}
              style:width="{width + 1}ch"
            >
              {row.old ?? ''}
            </span>
            <span
              class={cn(
                'shrink-0 pr-2 text-right tabular-nums select-none',
                row.kind === 'context' ? 'text-faint' : 'text-muted',
              )}
              style:width="{width + 2}ch"
            >
              {row.new ?? ''}
            </span>
          {/if}
          <span
            class={cn(
              'w-4 shrink-0 pl-1 select-none',
              row.kind === 'add' ? 'text-ok' : row.kind === 'del' ? 'text-error' : 'text-faint',
            )}
          >
            {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}
          </span>
          <span class="pr-4 whitespace-pre text-fg"><VisibleText text={row.text} /></span>
          {#if row.kind !== 'del' && !decision}
            <button
              type="button"
              class="sticky right-2 ml-auto shrink-0 px-1 text-faint opacity-0 group-hover:opacity-100 hover:text-fg focus-visible:opacity-100"
              title={t('review.comment')}
              aria-label={t('review.comment')}
              data-review-comment={r}
              onclick={() => write(r)}
            >
              <MessageSquarePlus class="size-3.5" />
            </button>
          {/if}
        </div>
        {#if editing === r}
          <div class="flex flex-col gap-1.5 bg-hover px-3 py-2 font-sans">
            <textarea
              class="h-14 w-full max-w-[640px] resize-y rounded-sm border border-line-strong surface-card px-2 py-1 text-label text-fg outline-none focus:border-fg"
              placeholder={t('review.comment.placeholder')}
              aria-label={t('review.comment')}
              data-review-comment-text
              bind:value={words}></textarea>
            <span class="flex gap-1.5 text-caption">
              <button
                type="button"
                class="h-6 rounded-xs border border-line-strong px-2 text-fg hover:bg-ground"
                data-review-comment-save
                onclick={() => save(r, row.new, row.text)}
              >
                {t('review.comment.save')}
              </button>
              <button
                type="button"
                class="h-6 rounded-xs px-2 text-muted hover:text-fg"
                onclick={() => (editing = null)}
              >
                {t('review.comment.cancel')}
              </button>
            </span>
          </div>
        {:else}
          {#each comments.filter((c) => c.row === r) as c (c.row)}
            <div
              class="flex items-start gap-2 bg-hover px-3 py-1.5 font-sans text-label"
              data-review-commented={r}
            >
              <button
                type="button"
                class="min-w-0 flex-1 text-left whitespace-pre-wrap text-nav"
                onclick={() => write(r)}
              >
                {c.comment}
              </button>
              <button
                type="button"
                class="shrink-0 text-caption text-faint hover:text-fg"
                onclick={() => oncomment({ ...c, comment: '' })}
              >
                {t('review.comment.remove')}
              </button>
            </div>
          {/each}
        {/if}
      {/each}
      {#if rows.length > CAP}
        <button
          type="button"
          class="px-3 pt-1 text-caption text-muted hover:text-fg"
          onclick={() => (all = !all)}
        >
          {all ? t('tool.showLess') : t('toolCard.patch.all', { count: rows.length })}
        </button>
      {/if}
    </div>
  {/if}
</div>
