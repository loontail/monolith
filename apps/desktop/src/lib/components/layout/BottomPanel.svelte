<script lang="ts">
  // The terminal panel's place under the centre (shell.md 2.8; SH-4 draws the panel): resized at
  // its top edge, hidden at every start, mounted when it is first shown, with its state kept
  // while it is hidden.
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { clampTerminal, TERMINAL_HEIGHT, TERMINAL_SHARE } from '$lib/stores/layout.svelte';
  import { cn } from '$lib/utils';
  import TerminalPanel from '../terminal/TerminalPanel.svelte';

  const t = i18n.t;

  let section: HTMLElement | undefined = $state();
  // The centre's height (the column the panel shares with the main area) caps the panel.
  let centreHeight = $state(800);
  let shown = $derived(clampTerminal(layout.terminalHeight, centreHeight));
  let mounted = $state(false);

  $effect(() => {
    if (layout.terminalOpen) mounted = true;
  });

  $effect(() => {
    const column = section?.parentElement;
    if (!column) return;
    const observer = new ResizeObserver(() => (centreHeight = column.clientHeight));
    observer.observe(column);
    centreHeight = column.clientHeight;
    return () => observer.disconnect();
  });

  // Hiding the panel takes the keyboard out of it (its terminal keeps running).
  $effect(() => {
    if (layout.terminalOpen) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && section?.contains(focused)) focused.blur();
  });

  let drag: { y: number; height: number } | null = null;

  function onpointerdown(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag = { y: event.clientY, height: shown };
  }

  function onpointermove(event: PointerEvent): void {
    if (drag)
      layout.setTerminalHeight(clampTerminal(drag.height + (drag.y - event.clientY), centreHeight), false);
  }

  function onpointerup(): void {
    if (!drag) return;
    drag = null;
    layout.setTerminalHeight(shown);
  }

  function onkeydown(event: KeyboardEvent): void {
    const step = event.shiftKey ? 64 : 16;
    if (event.key === 'ArrowUp') layout.setTerminalHeight(clampTerminal(shown + step, centreHeight));
    else if (event.key === 'ArrowDown') layout.setTerminalHeight(clampTerminal(shown - step, centreHeight));
    else return;
    event.preventDefault();
  }
</script>

{#if mounted}
  <section
    bind:this={section}
    aria-label={t('terminal.panel')}
    class={cn('relative flex shrink-0 flex-col border-t border-line', !layout.terminalOpen && 'hidden')}
    data-own-esc
    data-bottom-panel="open"
    style:height="{shown}px"
  >
    <!-- The resize handle: drag it, or focus it and use the arrow keys. -->
    <button
      type="button"
      aria-label={t('terminal.resize')}
      title={`${shown} px (${TERMINAL_HEIGHT.min}–${Math.floor(centreHeight * TERMINAL_SHARE)})`}
      class="absolute inset-x-0 -top-[3px] z-resize h-[6px] cursor-row-resize outline-none hover:bg-line-strong focus-visible:bg-line-strong"
      {onpointerdown}
      {onpointermove}
      {onpointerup}
      onpointercancel={onpointerup}
      {onkeydown}
    ></button>
    <div class="min-h-0 flex-1">
      <TerminalPanel visible={layout.terminalOpen} />
    </div>
  </section>
{/if}
