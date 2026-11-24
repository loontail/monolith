<script lang="ts">
  // Quiet marks in the stream: compaction, an interrupt, a turn that stopped with an error,
  // and what the CLI tells the chat besides: its notifications and Dardanus's own notices
  // (the CLI-version notice), and a refused answer (with the model that answered instead).
  // W2-05: a runtime warning, one row per code and process with its repeats counted
  // (BT-05), and auto mode's classifier-charges notice, once per chat. None of them offers
  // an action (C5).
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import Gauge from '@lucide/svelte/icons/gauge';
  import Info from '@lucide/svelte/icons/info';
  import ShieldAlert from '@lucide/svelte/icons/shield-alert';
  import Square from '@lucide/svelte/icons/square';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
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
  {#if item.notice === 'warning'}
    <p
      class="flex items-start gap-2 text-[12.5px] leading-5 text-muted-foreground select-text [overflow-wrap:anywhere]"
      role="note"
      data-notice="warning"
      data-code={item.code}
    >
      {#if item.level === 'warning'}
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-state-attention" />
      {:else}
        <Info class="mt-0.5 size-3.5 shrink-0" />
      {/if}
      <span class="min-w-0">
        {item.text || t('notice.warning.other', { code: item.code ?? '' })}
        {#if item.count > 1}
          <span class="ml-1 text-faint tabular-nums" data-repeats={item.count}>
            {t('notice.warning.repeats', { count: item.count })}
          </span>
        {/if}
      </span>
    </p>
  {:else if item.notice === 'classifier'}
    <div
      class="flex items-start gap-2 text-[12.5px] leading-5 text-muted-foreground select-text [overflow-wrap:anywhere]"
      role="note"
      data-notice="classifier"
    >
      <Gauge class="mt-0.5 size-3.5 shrink-0" />
      <p class="min-w-0">
        {item.text}
        <span class="block text-faint">{t('notice.classifier.hint')}</span>
      </p>
    </div>
  {:else if item.notice === 'notification' || item.notice === 'refusal'}
    <p
      class={[
        'flex items-start gap-2 text-[12.5px] leading-5 select-text [overflow-wrap:anywhere]',
        item.level === 'warning' ? 'text-state-attention' : 'text-muted-foreground',
      ]}
      role="note"
      data-notice={item.notice}
    >
      {#if item.notice === 'refusal'}
        <ShieldAlert class="mt-0.5 size-3.5 shrink-0" />
      {:else if item.level === 'warning'}
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0" />
      {:else}
        <Info class="mt-0.5 size-3.5 shrink-0" />
      {/if}
      <span class="min-w-0">{item.text || t('notice.refusal')}</span>
    </p>
  {:else if item.notice === 'interrupted'}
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
      <p class="text-[13px] font-medium text-foreground">{t(item.start ? 'turn.start' : 'turn.failed')}</p>
      <p class="text-[12.5px] text-muted-foreground" data-turn-failed={item.start?.reason ?? item.subtype}>
        {#if item.start}
          {t(item.start.reason === 'conversationNotFound' ? 'turn.start.notFound' : 'turn.start.other')}
        {:else}
          {t(FAILED[item.subtype] ?? 'turn.failed.other')}
        {/if}
      </p>
      {#if item.message}
        <p class="mt-0.5 font-mono text-[12px] leading-5 break-words text-body select-text">{item.message}</p>
      {/if}
    </div>
  </div>
{/if}
