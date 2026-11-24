<script lang="ts">
  // After a turn: a muted line with its duration, tokens (in, out, of the output thinking),
  // and Copy for the turn's answer. The cost, an API-equivalent estimate (brief 8.6), shows
  // only with its label and only with "Show cost estimates" on (W3-05, ux-audit P2-3). A
  // turn the CLI started itself says why, from its `origin` (W3-01a, G13): "After Agent
  // Explore finished", "Started by a scheduled run", "From another session".
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import { formatCost, formatDuration, formatTokens } from '$lib/chat/format';
  import type { TurnItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions, settings } from '$lib/stores';
  import { KIND_LABEL } from '../../activity/kinds';

  let { item }: { item: TurnItem } = $props();
  const t = i18n.t;
  let copied = $state(false);

  let input = $derived(item.usage.input + item.usage.cacheRead + item.usage.cacheWrite);
  let cost = $derived(settings.showCostEstimate ? formatCost(item.costUsd) : '');
  let duration = $derived(formatDuration(item.durationMs));

  /** The task whose end started the turn (by its run), in whichever chat knows it. */
  function taskName(runId: string | null): string | null {
    if (!runId) return null;
    for (const session of sessions.live.values())
      for (const task of session.parts.activity.tasks.values())
        if (task.runId === runId) {
          const kind = t(KIND_LABEL[task.kind]);
          const name = task.kind === 'agent' ? (task.subagentType ?? task.title) : task.title;
          return name ? `${kind} ${name}` : kind;
        }
    return null;
  }
  let origin = $derived.by((): string | null => {
    const o = item.origin;
    if (!o || o.kind === 'human') return null;
    switch (o.kind) {
      case 'task-notification': {
        const name = taskName(o.runId);
        return name ? t('activity.origin.task', { name }) : t('activity.origin.taskNotification');
      }
      case 'peer':
        return t('activity.origin.peer');
      case 'channel':
        return t('activity.origin.channel');
      case 'auto-continuation':
        return t('activity.origin.auto');
      default:
        // A wakeup's or a cron's fire (its kind is not documented for raw clients yet, V1).
        return t('activity.origin.scheduled');
    }
  });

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
    {#if origin}
      <span class="text-muted-foreground" data-turn-origin={item.origin?.kind}>{origin}</span>
      {#if duration || input > 0 || item.usage.output > 0 || cost}<span aria-hidden="true">·</span>{/if}
    {/if}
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
      <span title={t('turn.costTitle')} data-turn-cost>{t('usage.costEstimate', { cost })}</span>
    {/if}
  </span>
</div>
