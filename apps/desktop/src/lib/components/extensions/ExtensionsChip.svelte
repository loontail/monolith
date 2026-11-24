<script lang="ts">
  // The composer's Extensions chip (W3-02a): shown only when an MCP server failed or needs
  // sign-in, or a plugin failed to load, counted from what the chat already received (init,
  // earlier answers). It sends nothing itself, ever (D1: an always-visible chip never reads);
  // a click opens the Extensions tab, which is the view that asks.
  //
  // W3-02b: also shown, muted, when the chat has its own extension choices (how many), so a
  // chat that runs with something turned off says so where the user types.
  import Blocks from '@lucide/svelte/icons/blocks';
  import { choiceCount, problemCount, serverRows } from '$lib/extensions/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import type { ChatChipProps } from '../composer/slots';

  let { session, compact = false }: ChatChipProps = $props();
  const t = i18n.t;

  let part = $derived(session.parts.extensions);
  let count = $derived(
    problemCount(serverRows(session.init?.mcpServers ?? [], part, part.choices), part.loaded),
  );
  let chosen = $derived(choiceCount(part.choices));
  let label = $derived(
    count > 0
      ? count === 1
        ? t('extensions.chip.label.one')
        : t('extensions.chip.label', { count })
      : chosen === 1
        ? t('extensions.choices.count.one')
        : t('extensions.choices.count', { count: chosen }),
  );

  function openTab(): void {
    ui.panelTab = 'extensions';
    ui.panelOpen = true;
  }
</script>

{#if count > 0 || chosen > 0}
  <button
    type="button"
    class={cn(
      'flex h-8 min-w-0 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition-colors duration-150 hover:bg-hover',
      count > 0 ? 'text-state-attention' : 'text-muted-foreground',
    )}
    aria-label={label}
    title={count > 0 ? t('extensions.chip.title') : label}
    data-extensions-chip
    data-extensions-chip-kind={count > 0 ? 'problems' : 'choices'}
    onclick={openTab}
  >
    <Blocks class="size-4 shrink-0" aria-hidden="true" />
    <span class="font-mono tabular-nums">{count > 0 ? count : chosen}</span>
    {#if !compact}<span class="sr-only">{label}</span>{/if}
  </button>
{/if}
