<script lang="ts">
  // The terminal panel's place: the foot of the view's main island (`span`, layout/island.svelte.ts),
  // under a line across the island, its own corners round with the island's, the island's content
  // ending over it. Sized at its top edge, hidden at every start. It is mounted when it is first shown and keeps its state while it is hidden. Opening it
  // focuses its shell; hiding it gives the focus back. The panel and its terminal emulator are a chunk
  // of their own, loaded at that first showing: the start loads neither. A chunk that could not be
  // loaded says so, and is asked for again.
  import { untrack } from 'svelte';
  import { ErrorState, ResizeHandle } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { clampTerminal, TERMINAL_HEIGHT, TERMINAL_SHARE } from '$lib/stores/layout.svelte';
  import type { IslandSpan } from '@monolith/design-system/islands';
  import { cn } from '@monolith/design-system/utils';
  import { focusInto } from './focus';
  import { keepsClear } from './notices';

  const terminalPanel = () => import('../terminal/TerminalPanel.svelte');
  let attempt = $state(0);

  /** `centre`: the height the panel shares with the tab's islands, px; `span`: the main island's place. */
  let { centre, span = { left: 0, right: 0 } }: { centre: number; span?: IslandSpan } = $props();
  const t = i18n.t;

  let section: HTMLElement | undefined = $state();
  let shown = $derived(clampTerminal(layout.terminalHeight, centre));
  let max = $derived(Math.max(TERMINAL_HEIGHT.min, Math.floor(centre * TERMINAL_SHARE)));
  let mounted = $state(false);
  /** What had the focus before the panel was opened. */
  let before: HTMLElement | null = null;

  $effect.pre(() => {
    if (!layout.terminalOpen) return;
    const now = document.activeElement;
    if (now instanceof HTMLElement && now !== document.body && !section?.contains(now)) before = now;
    mounted = true;
  });

  // Hidden, its shells run on; the keyboard goes back to where it was, else to the composer, else into
  // the tab on screen as any hand-over does (the card or bar in a chat's composer place, an editor,
  // the tab in the strip). With its last tab the focus in it is gone already.
  $effect(() => {
    if (layout.terminalOpen || !mounted) return;
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || !(focused === document.body || section?.contains(focused)))
      return;
    focused.blur();
    const back = before?.isConnected && !before.closest('[inert]') ? before : null;
    const composer = document.querySelector<HTMLElement>(
      '[data-tab-view]:not([inert]) [data-composer] textarea',
    );
    const to = back ?? composer;
    to?.focus({ preventScroll: true });
    if (to && document.activeElement === to) return;
    return untrack(() => focusInto(layout.active.id));
  });
</script>

{#if mounted}
  <section
    bind:this={section}
    aria-label={t('shell.window.terminal')}
    class={cn(
      'absolute bottom-0 flex flex-col rounded-b-lg border-t border-line surface-side',
      !layout.terminalOpen && 'hidden',
    )}
    style:left="{span.left}px"
    style:right="{span.right}px"
    style:height="{shown}px"
    data-measure="terminal"
    data-terminal-place
    {@attach keepsClear}
    data-own-esc
  >
    <ResizeHandle
      axis="y"
      reverse
      class="absolute inset-x-0 top-0 -translate-y-1/2"
      label={t('shell.window.terminalSize')}
      value={shown}
      min={TERMINAL_HEIGHT.min}
      {max}
      default={TERMINAL_HEIGHT.default}
      onchange={(height) => layout.setTerminalHeight(height, false)}
      onend={(height) => layout.setTerminalHeight(height)}
    />
    <!-- Its content is cut by the island's corners; the edge over its top is not. -->
    <div class="min-h-0 flex-1 overflow-hidden rounded-b-lg">
      {#key attempt}
        {#await terminalPanel() then { default: TerminalPanel }}
          <TerminalPanel visible={layout.terminalOpen} />
        {:catch}
          <ErrorState
            scale="panel"
            text={t('shell.terminal.loadFailed')}
            actions={[{ label: t('ui.tryAgain'), onclick: () => (attempt += 1) }]}
            data-terminal-failed
          />
        {/await}
      {/key}
    </div>
  </section>
{/if}
