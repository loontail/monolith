<script lang="ts">
  // The composer's Extensions chip (W3-02a): shown only when an MCP server failed or needs
  // sign-in, or a plugin failed to load, counted from what the chat already received (init,
  // earlier answers). It sends nothing itself, ever (D1: an always-visible chip never reads);
  // a click opens the Extensions tab, which is the view that asks.
  import Blocks from '@lucide/svelte/icons/blocks';
  import { problemCount, serverRows } from '$lib/extensions/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import type { ChatChipProps } from '../composer/slots';

  let { session, compact = false }: ChatChipProps = $props();
  const t = i18n.t;

  let part = $derived(session.parts.extensions);
  let count = $derived(problemCount(serverRows(session.init?.mcpServers ?? [], part), part.loaded));
  let label = $derived(count === 1 ? t('extensions.chip.label.one') : t('extensions.chip.label', { count }));

  function openTab(): void {
    ui.panelTab = 'extensions';
    ui.panelOpen = true;
  }
</script>

{#if count > 0}
  <button
    type="button"
    class={cn(
      'flex h-8 min-w-0 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] text-state-attention transition-colors duration-150 hover:bg-hover',
    )}
    aria-label={label}
    title={t('extensions.chip.title')}
    data-extensions-chip
    onclick={openTab}
  >
    <Blocks class="size-4 shrink-0" aria-hidden="true" />
    <span class="font-mono tabular-nums">{count}</span>
    {#if !compact}<span class="sr-only">{label}</span>{/if}
  </button>
{/if}
