<script lang="ts">
  // Thinking, collapsed to one line ("Thought for 12s"); it expands to muted text.
  import Brain from '@lucide/svelte/icons/brain';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { ThinkingItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let { item }: { item: ThinkingItem } = $props();
  const t = i18n.t;
  let open = $state(false);

  let label = $derived.by(() => {
    if (item.streaming) return t('thinking.running');
    if (item.redacted) return t('thinking.redacted');
    const ms = (item.endedAt ?? item.startedAt) - item.startedAt;
    const s = Math.round(ms / 1000);
    if (s < 1) return t('thinking.brief');
    if (s < 60) return t('thinking.done', { seconds: s });
    return t('thinking.minutes', { minutes: Math.floor(s / 60), seconds: s % 60 });
  });
  let expandable = $derived(!item.redacted && item.text.trim() !== '');
</script>

<div>
  <button
    type="button"
    class="group/think -mx-2 flex h-8 w-[calc(100%+16px)] items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors duration-150 hover:bg-hover disabled:hover:bg-transparent"
    aria-expanded={expandable ? open : undefined}
    disabled={!expandable}
    onclick={() => (open = !open)}
  >
    <Brain class={cn('size-4 shrink-0 text-muted-foreground', item.streaming && 'animate-pulse')} />
    <span class={cn('text-muted-foreground', item.streaming && 'shimmer')}>{label}</span>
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
