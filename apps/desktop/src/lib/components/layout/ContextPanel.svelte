<script lang="ts">
  // The right panel in the old chrome (SH-2 draws its frame and its buttons): the four panels of
  // the registry as tabs of one header, the open one below. A click on the open tab closes the
  // panel; its left edge resizes it. Under 1100 px it floats over the centre (`overlay`).
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, layout, sessions } from '$lib/stores';
  import { PANEL_WIDTH, type PanelId } from '$lib/stores/layout.svelte';
  import { cn } from '$lib/utils';
  import InnerTabs from '../shell/panels/InnerTabs.svelte';
  import { PANELS, type PanelContext } from '../shell/registry';

  let { overlay = false }: { overlay?: boolean } = $props();
  const t = i18n.t;

  let chat = $derived(layout.chatId ? (app.chat(layout.chatId) ?? null) : null);
  let context = $derived<PanelContext>({
    projectId: layout.projectId,
    chat,
    session: chat ? (sessions.get(chat.session.id) ?? null) : null,
  });
  let entry = $derived(PANELS.find((p) => p.id === layout.panel));

  // The panel's width, from its left edge (a drag, or the arrow keys on the handle).
  let widthDrag: { x: number; width: number } | null = null;

  function onWidthDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    widthDrag = { x: event.clientX, width: layout.panelWidth };
  }
  function onWidthMove(event: PointerEvent): void {
    if (widthDrag) layout.setPanelWidth(widthDrag.width + (widthDrag.x - event.clientX), false);
  }
  function onWidthUp(): void {
    if (!widthDrag) return;
    widthDrag = null;
    layout.setPanelWidth(layout.panelWidth);
  }
  function onWidthKey(event: KeyboardEvent): void {
    const step = event.shiftKey ? 48 : 16;
    if (event.key === 'ArrowLeft') layout.setPanelWidth(layout.panelWidth + step);
    else if (event.key === 'ArrowRight') layout.setPanelWidth(layout.panelWidth - step);
    else return;
    event.preventDefault();
  }

  // Esc closes the floating panel (it never reaches the chat behind it).
  function onkeydown(event: KeyboardEvent): void {
    if (overlay && event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      layout.closePanel();
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside
  aria-label={entry ? t(entry.label) : undefined}
  class={cn(
    'relative flex h-full shrink-0 flex-col surface-side',
    overlay ? 'overflow-hidden rounded-md border border-line-strong shadow-pop' : 'border-l border-line',
  )}
  style:width="{layout.panelWidth}px"
  data-context-panel
  data-panel={entry?.id}
  data-own-esc
  {onkeydown}
>
  {#if !overlay}
    <!-- The left edge: drag it, or focus it and use the arrow keys. -->
    <button
      type="button"
      aria-label={t('layout.panel.resize')}
      title={`${layout.panelWidth} px (${PANEL_WIDTH.min}–${PANEL_WIDTH.max})`}
      class="absolute inset-y-0 -left-[3px] z-resize w-[6px] cursor-col-resize outline-none hover:bg-line-strong focus-visible:bg-line-strong"
      onpointerdown={onWidthDown}
      onpointermove={onWidthMove}
      onpointerup={onWidthUp}
      onpointercancel={onWidthUp}
      ondblclick={() => layout.setPanelWidth(PANEL_WIDTH.default)}
      onkeydown={onWidthKey}
    ></button>
  {/if}
  <div class="h-9 shrink-0 border-b border-line px-4">
    <InnerTabs
      items={PANELS.map((p) => ({ id: p.id, label: t(p.label) }))}
      active={layout.panel}
      label={t('layout.panel')}
      onselect={(id) => layout.togglePanel(id as PanelId)}
    />
  </div>
  {#if entry}
    {@const View = entry.view}
    <div class="flex min-h-0 flex-1 flex-col">
      <View {context} />
    </div>
  {/if}
</aside>
