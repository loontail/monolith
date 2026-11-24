<script lang="ts">
  // Find in the active terminal's scrollback (the search addon): Enter finds the next
  // match, Shift+Enter the previous one, Escape closes. Nothing reaches the shell.
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import X from '@lucide/svelte/icons/x';
  import { i18n } from '$lib/i18n/index.svelte';
  import IconButton from '../IconButton.svelte';

  let {
    find,
    onclose,
  }: {
    /** Finds the query; false when there is no match. */
    find: (query: string, backwards: boolean) => boolean;
    onclose: () => void;
  } = $props();
  const t = i18n.t;

  let query = $state('');
  let missing = $state(false);
  let input: HTMLInputElement | undefined = $state();

  $effect(() => {
    input?.focus();
  });

  function go(backwards: boolean): void {
    missing = query !== '' && !find(query, backwards);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      go(event.shiftKey);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    }
  }
</script>

<div
  class="absolute top-2 right-3 z-10 flex items-center gap-1 rounded-lg border border-border bg-popover p-1 pl-2 shadow-lg"
>
  <input
    bind:this={input}
    bind:value={query}
    oninput={() => go(false)}
    {onkeydown}
    aria-label={t('terminal.findPlaceholder')}
    placeholder={t('terminal.findPlaceholder')}
    class="h-6 w-48 bg-transparent text-[12.5px] text-foreground outline-none placeholder:text-faint"
  />
  {#if missing}
    <span class="px-1 text-[11.5px] text-muted-foreground">{t('terminal.findNone')}</span>
  {/if}
  <IconButton label={t('terminal.findPrevious')} size="icon-xs" onclick={() => go(true)}>
    <ArrowUp />
  </IconButton>
  <IconButton label={t('terminal.findNext')} size="icon-xs" onclick={() => go(false)}>
    <ArrowDown />
  </IconButton>
  <IconButton label={t('terminal.findClose')} size="icon-xs" onclick={onclose}><X /></IconButton>
</div>
