<script lang="ts">
  // The bottom panel region (W3-15; placed by W3-13 phase B under the centre only): the
  // registered views of BOTTOM_PANELS, resizable from its top edge, maximized to fill the
  // centre (W3-13). It is hidden at every start, and a view mounts only when it is first
  // shown (its views keep their state while the panel is hidden). Its height is kept per
  // project (stores/layout.svelte.ts), else the window's last height.
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout, ui } from '$lib/stores';
  import { BOTTOM_PANELS } from '$lib/stores/ui.svelte';
  import { cn } from '$lib/utils';
  import { BOTTOM_PANEL_VIEWS, clampHeight, DEFAULT_HEIGHT, MAX_SHARE, MIN_HEIGHT } from './bottom-panels';

  const t = i18n.t;
  const HEIGHT_KEY = 'monolith.bottomPanel.height';

  function loadHeight(): number {
    try {
      const raw = Number(globalThis.localStorage?.getItem(HEIGHT_KEY));
      return raw > 0 ? raw : DEFAULT_HEIGHT;
    } catch {
      return DEFAULT_HEIGHT;
    }
  }

  function saveHeight(value: number): void {
    try {
      globalThis.localStorage?.setItem(HEIGHT_KEY, String(value));
    } catch {
      // No storage: the height lasts for this run.
    }
  }

  let section: HTMLElement | undefined = $state();
  // The centre's height (the column the panel shares with the main area) caps the panel.
  let centreHeight = $state(800);
  let fallback = $state(loadHeight());
  let height = $derived(layout.bottomHeight > 0 ? layout.bottomHeight : fallback);
  let shown = $derived(layout.bottomMaximized ? centreHeight : clampHeight(height, centreHeight));

  $effect(() => {
    const column = section?.parentElement;
    if (!column) return;
    const observer = new ResizeObserver(() => (centreHeight = column.clientHeight));
    observer.observe(column);
    centreHeight = column.clientHeight;
    return () => observer.disconnect();
  });
  // Views mount the first time they are shown, then stay.
  let mounted = $state<Record<string, boolean>>({});

  $effect(() => {
    if (ui.bottomOpen && !mounted[ui.bottomPanel]) mounted[ui.bottomPanel] = true;
  });

  // Hiding the panel takes the keyboard out of it (its terminal keeps running).
  $effect(() => {
    if (ui.bottomOpen) return;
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
    if (!drag) return;
    layout.bottomMaximized = false;
    layout.setBottomHeight(clampHeight(drag.height + (drag.y - event.clientY), centreHeight), false);
  }

  function onpointerup(): void {
    if (!drag) return;
    drag = null;
    fallback = shown;
    saveHeight(shown);
    layout.setBottomHeight(shown);
  }

  function onkeydown(event: KeyboardEvent): void {
    const step = event.shiftKey ? 64 : 16;
    let next: number;
    if (event.key === 'ArrowUp') next = clampHeight(shown + step, centreHeight);
    else if (event.key === 'ArrowDown') next = clampHeight(shown - step, centreHeight);
    else return;
    event.preventDefault();
    layout.bottomMaximized = false;
    fallback = next;
    saveHeight(next);
    layout.setBottomHeight(next);
  }
</script>

{#if Object.keys(mounted).length > 0}
  <section
    bind:this={section}
    aria-label={t('terminal.panel')}
    class={cn('relative flex shrink-0 flex-col border-t border-line', !ui.bottomOpen && 'hidden')}
    data-own-esc
    data-bottom-panel={layout.bottomMaximized ? 'maximized' : 'open'}
    style:height="{shown}px"
  >
    <!-- The resize handle: drag it, or focus it and use the arrow keys. -->
    <button
      type="button"
      aria-label={t('terminal.resize')}
      title={`${shown} px (${MIN_HEIGHT}–${Math.floor(centreHeight * MAX_SHARE)})`}
      class="absolute inset-x-0 -top-[3px] z-resize h-[6px] cursor-row-resize outline-none hover:bg-line-strong focus-visible:bg-line-strong"
      {onpointerdown}
      {onpointermove}
      {onpointerup}
      onpointercancel={onpointerup}
      {onkeydown}
    ></button>
    {#each BOTTOM_PANELS as panel (panel.id)}
      {#if mounted[panel.id]}
        {@const View = BOTTOM_PANEL_VIEWS[panel.id]}
        <div class={cn('min-h-0 flex-1', ui.bottomPanel !== panel.id && 'hidden')}>
          <View visible={ui.bottomOpen && ui.bottomPanel === panel.id} />
        </div>
      {/if}
    {/each}
  </section>
{/if}
