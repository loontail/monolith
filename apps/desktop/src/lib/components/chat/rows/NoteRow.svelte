<script lang="ts">
  // Quiet marks in the stream: compaction, an interrupt, a turn that stopped with an error.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import Square from '@lucide/svelte/icons/square';
  import type { FailedItem, NoticeItem } from '$lib/chat/timeline.svelte';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';

  let { item }: { item: NoticeItem | FailedItem } = $props();
  const t = i18n.t;

  const FAILED: Readonly<Record<string, MessageKey>> = {
    error_max_turns: 'turn.failed.maxTurns',
    error_during_execution: 'turn.failed.execution',
    error_max_budget_usd: 'turn.failed.budget',
  };
</script>

{#if item.kind === 'notice'}
  {#if item.notice === 'interrupted'}
    <p class="flex h-7 items-center gap-2 text-[12.5px] text-muted-foreground">
      <Square class="size-3 fill-current" />{t('notice.interrupted')}
    </p>
  {:else}
    <div class="flex h-8 items-center gap-3 text-[12px] text-faint" role="separator">
      <span class="h-px flex-1 bg-border"></span>
      <span class={item.notice === 'compacting' ? 'shimmer' : undefined}>
        {item.notice === 'compacting' ? t('notice.compacting') : t('notice.compacted')}
      </span>
      <span class="h-px flex-1 bg-border"></span>
    </div>
  {/if}
{:else}
  <div
    class="flex items-start gap-3 rounded-xl border border-state-error/25 bg-state-error/[0.06] px-3.5 py-2.5"
  >
    <CircleAlert class="mt-0.5 size-4 shrink-0 text-state-error" />
    <div class="min-w-0 flex-1">
      <p class="text-[13px] font-medium text-foreground">{t('turn.failed')}</p>
      <p class="text-[12.5px] text-muted-foreground">{t(FAILED[item.subtype] ?? 'turn.failed.other')}</p>
      {#if item.message}
        <p class="mt-0.5 font-mono text-[12px] leading-5 break-words text-body select-text">{item.message}</p>
      {/if}
    </div>
  </div>
{/if}
