<script lang="ts">
  // What an agent or a schedule was asked, as plain text: eight lines, then "Show all", which hands
  // the focus to the text it opened. In a card; or, with `from`, as the message an agent was given,
  // who gave it over its text ("Task from this chat").
  import { tick, type Snippet } from 'svelte';
  import { Button } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';

  let { text, from }: { text: string; from?: Snippet } = $props();
  const t = i18n.t;

  let all = $state(false);
  let box: HTMLElement | undefined = $state();
  let cut = $state(false);

  async function showAll(): Promise<void> {
    all = true;
    await tick();
    box?.focus();
  }

  // Whether eight lines hold it, at the card's width.
  $effect(() => {
    const el = box;
    if (!el || all) return;
    const look = () => (cut = el.scrollHeight > el.clientHeight + 1);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  });
</script>

<div
  class={cn(
    'grid',
    // As a message, or as a card's row: in a panel's, on its line (`--row-x`).
    from
      ? 'gap-0.5 rounded-lg bg-selected px-3.5 py-2.5 text-row leading-name'
      : 'gap-1 px-[var(--row-x,var(--space-card))] py-3',
  )}
  data-agent-task
>
  {#if from}
    <p class="flex min-w-0 flex-wrap items-center gap-x-1 text-caption text-faint" data-agent-task-from>
      {@render from()}
    </p>
  {/if}
  <p
    bind:this={box}
    tabindex="-1"
    class={cn('wrap-anywhere whitespace-pre-wrap select-text', !all && 'line-clamp-8')}
  >
    {text}
  </p>
  {#if cut && !all}
    <Button variant="ghost" size="sm" class="-ml-2.5 self-start" onclick={showAll}>
      {t('ui.showAll')}
    </Button>
  {/if}
</div>
