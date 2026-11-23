<script lang="ts">
  // Thinking, collapsed to one line. While the model thinks the row counts the seconds and
  // the CLI's token estimate ("Thinking… 12s · ↓ 1.2k tokens"); afterwards "Thought for
  // 12s · 1.2k tokens". It expands to the muted text when the model shared one.
  import Brain from '@lucide/svelte/icons/brain';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { formatTokens } from '$lib/chat/format';
  import type { ThinkingItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let { item }: { item: ThinkingItem } = $props();
  const t = i18n.t;
  let open = $state(false);

  // Live seconds while it streams (display only).
  let now = $state(Date.now());
  $effect(() => {
    if (!item.streaming) return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });

  function seconds(ms: number): string {
    const s = Math.max(0, Math.round(ms / 1000));
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
  }

  let label = $derived.by(() => {
    if (item.streaming) return t('thinking.running');
    if (item.redacted) return t('thinking.redacted');
    const ms = (item.endedAt ?? item.startedAt) - item.startedAt;
    const s = Math.round(ms / 1000);
    if (s < 1) return t('thinking.brief');
    if (s < 60) return t('thinking.done', { seconds: s });
    return t('thinking.minutes', { minutes: Math.floor(s / 60), seconds: s % 60 });
  });
  let live = $derived(item.streaming && now - item.startedAt >= 1000 ? seconds(now - item.startedAt) : '');
  let tokens = $derived(item.tokens !== null && item.tokens > 0 ? formatTokens(item.tokens) : '');
  let expandable = $derived(!item.redacted && item.text.trim() !== '');
</script>

<div data-thinking={item.streaming ? 'live' : 'done'}>
  <button
    type="button"
    class="group/think -mx-2 flex h-8 w-[calc(100%+16px)] items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors duration-150 hover:bg-hover disabled:hover:bg-transparent"
    aria-expanded={expandable ? open : undefined}
    disabled={!expandable}
    title={!expandable && !item.streaming && !item.redacted ? t('thinking.hidden') : undefined}
    onclick={() => (open = !open)}
  >
    <Brain class={cn('size-4 shrink-0 text-muted-foreground', item.streaming && 'animate-pulse')} />
    <span class={cn('text-muted-foreground', item.streaming && 'shimmer')}>{label}</span>
    {#if live}<span class="text-faint tabular-nums">{live}</span>{/if}
    {#if tokens}
      <span class="text-faint tabular-nums" title={t('thinking.tokensTitle')}>
        · {item.streaming ? '↓ ' : ''}{t('thinking.tokens', { tokens })}
      </span>
    {/if}
    {#if expandable}
      <ChevronRight
        class={cn(
          'size-3.5 shrink-0 text-faint opacity-0 transition-[transform,opacity] duration-150 group-hover/think:opacity-100',
          open && 'rotate-90 opacity-100',
        )}
      />
    {/if}
  </button>
  {#if open && expandable}
    <div
      class="mt-1 mb-2 ml-[7px] border-l border-border-strong pl-[18px] text-[13px] leading-[1.65] whitespace-pre-wrap text-muted-foreground select-text [overflow-wrap:anywhere]"
    >
      {item.text}
    </div>
  {/if}
</div>
