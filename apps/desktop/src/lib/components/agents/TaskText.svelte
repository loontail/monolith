<script lang="ts">
  // What an agent or a schedule was asked, as plain text in its card: eight lines, then "Show all",
  // which hands the focus to the text it opened.
  import { tick } from 'svelte';
  import { Button } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let { text }: { text: string } = $props();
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

<div class="grid gap-1 px-3.5 py-[11px]" data-agent-task>
  <p
    bind:this={box}
    tabindex="-1"
    class={cn('wrap-anywhere whitespace-pre-wrap select-text', !all && 'line-clamp-8')}
  >
    {text}
  </p>
  {#if cut && !all}
    <Button variant="ghost" size="sm" class="-ml-2 self-start" onclick={showAll}>
      {t('ui.showAll')}
    </Button>
  {/if}
</div>
