<script lang="ts">
  // After a turn: a muted line with its duration, tokens (of the output, thinking) and cost
  // (an API-equivalent estimate, brief 8.6), and Copy for the turn's answer.
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import { formatCost, formatDuration, formatTokens } from '$lib/chat/format';
  import type { TurnItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  let { item }: { item: TurnItem } = $props();
  const t = i18n.t;
  let copied = $state(false);

  let input = $derived(item.usage.input + item.usage.cacheRead + item.usage.cacheWrite);
  let cost = $derived(formatCost(item.costUsd));
  let duration = $derived(formatDuration(item.durationMs));

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(item.answer);
      copied = true;
      setTimeout(() => (copied = false), 1400);
    } catch {
      // No clipboard access.
    }
  }
</script>

<div class="flex h-7 items-center gap-1 text-[12px] text-faint" data-turn-footer>
  {#if item.answer}
    <button
      type="button"
      class="-ml-1.5 flex h-6 items-center gap-1.5 rounded-md px-1.5 text-faint transition-colors duration-150 hover:bg-hover hover:text-foreground"
      aria-label={copied ? t('code.copied') : t('turn.copy')}
      title={copied ? t('code.copied') : t('turn.copy')}
      onclick={() => void copy()}
    >
      {#if copied}<Check class="size-3.5" />{:else}<Copy class="size-3.5" />{/if}
    </button>
  {/if}
  <span class="flex items-center gap-1.5 tabular-nums">
    {#if duration}<span>{duration}</span>{/if}
    {#if input > 0 || item.usage.output > 0}
      {#if duration}<span aria-hidden="true">·</span>{/if}
      <span
        title={t('turn.tokensTitle', {
          input: item.usage.input,
          cacheRead: item.usage.cacheRead,
          cacheWrite: item.usage.cacheWrite,
          output: item.usage.output,
        })}
      >
        {t('turn.tokens', { input: formatTokens(input), output: formatTokens(item.usage.output) })}
      </span>
      {#if item.usage.thinking > 0}
        <span title={t('turn.thinkingTitle', { tokens: item.usage.thinking })}>
          ({t('turn.thinking', { tokens: formatTokens(item.usage.thinking) })})
        </span>
      {/if}
    {/if}
    {#if cost}
      <span aria-hidden="true">·</span>
      <span title={t('turn.costTitle')}>{cost}</span>
    {/if}
  </span>
</div>
