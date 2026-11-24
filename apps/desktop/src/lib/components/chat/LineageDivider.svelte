<script lang="ts">
  // A divider of a branch's lineage view (W3-12; profiles.md 3.5): above a parent's history
  // "From “<title>”" with Open (the parent's own view), a stub line for a deleted parent, and
  // "Branched · <time>" above the branch's own messages. Text with an icon, never colour
  // alone; Open only opens a view.
  import GitFork from '@lucide/svelte/icons/git-fork';
  import History from '@lucide/svelte/icons/history';
  import type { LineageDivider } from '$lib/chat/lineage';
  import { i18n } from '$lib/i18n/index.svelte';

  let {
    divider,
    onOpen,
  }: {
    divider: LineageDivider;
    /** Opens the parent's own view. */
    onOpen?: (sessionId: string) => void;
  } = $props();
  const t = i18n.t;

  const when = (at: number) =>
    new Date(at).toLocaleString(undefined, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
</script>

<div
  class="flex items-center gap-3 py-1 text-[12px] leading-5 text-muted-foreground"
  role="separator"
  aria-orientation="horizontal"
  data-lineage={divider.type}
>
  <span class="h-px min-w-6 flex-1 bg-border" aria-hidden="true"></span>
  {#if divider.type === 'parent'}
    {@const link = divider.link}
    <History class="size-3.5 shrink-0" aria-hidden="true" />
    {#if link.exists}
      <span class="min-w-0 truncate" title={link.title}>
        {t(link.terminal ? 'branch.lineage.fromTerminal' : 'branch.lineage.from', { title: link.title })}
        {#if link.archived}<span class="text-faint"> · {t('branch.lineage.archived')}</span>{/if}
      </span>
      {#if onOpen}
        <button
          type="button"
          class="shrink-0 rounded-md px-1.5 text-foreground underline-offset-2 hover:underline focus-visible:underline"
          aria-label={t('branch.lineage.openHint', { title: link.title })}
          onclick={() => onOpen(link.sessionId)}
        >
          {t('branch.lineage.open')}
        </button>
      {/if}
    {:else}
      <span class="min-w-0 truncate" data-lineage-gone>
        {t('branch.lineage.gone', { title: link.title })}
      </span>
    {/if}
  {:else}
    <GitFork class="size-3.5 shrink-0" aria-hidden="true" />
    <span class="shrink-0">{t('branch.lineage.branched', { time: when(divider.at) })}</span>
  {/if}
  <span class="h-px min-w-6 flex-1 bg-border" aria-hidden="true"></span>
</div>
{#if divider.type === 'parent' && divider.loading}
  <p class="text-center text-[12px] text-faint" role="status">{t('branch.lineage.loading')}</p>
{:else if divider.type === 'parent' && divider.error}
  <p class="text-center text-[12px] text-state-error select-text" role="alert">
    {t('branch.lineage.failed', { message: divider.error })}
  </p>
{/if}
