<script lang="ts">
  // The right panel's frame, the last island of the row (layout/island.svelte.ts): a rounded sheet of
  // its own on the frame beside the view's islands, 8 px of the frame between them and no line, the
  // row's whole height: its head (44, no line at rest) with the panel's name, the page it shows and
  // its own action at its end, and the panel's view under it. The panel buttons stand in the frame
  // row. Its edge is that gap (IslandGap): dragged anywhere across it, or moved with the arrows.
  // Under 1100 px it floats over the view's right side, an island with its shadow, and a click
  // outside closes it. Every panel is an island, Files too: under glass a card with the islands' rim,
  // their light along its top and their shadow on the frame. It is a pane (`data-pane`): its views'
  // scrollers attach `scrollEdge`, which closes what passes under its head with a hairline. Over a
  // view that is one scroller right under it (Agents, Context) the head is glass: it stands over the
  // scroller, which runs to the panel's top under it (`over` in the registry).
  import { Bar, CutText, IslandGap, ResizeHandle, Tip } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { ISLAND_GAP } from '$lib/layout/island.svelte';
  import { PANEL_WIDTH } from '$lib/stores/layout.svelte';
  import { cn } from '$lib/utils';
  import { focusPanelButton, panelContext } from './panel';
  import { PANELS } from './registry';

  let { floating = false }: { floating?: boolean } = $props();
  const t = i18n.t;

  let root: HTMLElement | undefined = $state();
  let context = $derived(panelContext());
  let panel = $derived(PANELS.find((p) => p.id === layout.panelShown));

  /** The centre keeps a chat's least width beside it. */
  const CENTRE = 360;
  let max = $derived.by(() => {
    const content = layout.contentWidth;
    if (content === 0) return PANEL_WIDTH.max;
    const room = floating ? content : Math.max(PANEL_WIDTH.min, content - CENTRE - ISLAND_GAP);
    return Math.min(PANEL_WIDTH.max, room);
  });
  let width = $derived(Math.min(layout.panelWidth, max));

  // Esc goes back to the panel's button and closes a floating one; it never reaches the chat.
  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    const id = panel?.id ?? layout.panelToggled;
    if (floating) layout.closePanel();
    void focusPanelButton(id);
  }

  // Outside a floating panel: anything but its own menus and dialogs, and the panel buttons in the
  // frame row, which open and close it themselves.
  function onpointerdown(event: PointerEvent): void {
    const target = event.target;
    if (!floating || !(target instanceof Element) || root?.contains(target)) return;
    if (
      target.closest(
        '[data-overlay], [role="dialog"], [role="menu"], [role="listbox"], [data-notices], [data-panel-button]',
      )
    )
      return;
    layout.closePanel();
  }
</script>

<svelte:window {onpointerdown} />

{#snippet edge(className: string)}
  <ResizeHandle
    axis="x"
    reverse
    class={className}
    label={t('shell.panel.resize')}
    value={width}
    min={PANEL_WIDTH.min}
    {max}
    default={PANEL_WIDTH.default}
    onchange={(width) => layout.setPanelWidth(width, false)}
    onend={(width) => layout.setPanelWidth(width)}
  />
{/snippet}

{#if panel}
  {@const View = panel.view}
  {@const Page = panel.page}
  {@const Actions = panel.actions}
  {#if !floating}
    <!-- The frame between the islands, the panel's edge across its width; Esc on it as in the panel. -->
    <IslandGap
      axis="x"
      reverse
      label={t('shell.panel.resize')}
      value={width}
      min={PANEL_WIDTH.min}
      {max}
      default={PANEL_WIDTH.default}
      onchange={(width) => layout.setPanelWidth(width, false)}
      onend={(width) => layout.setPanelWidth(width)}
      {onkeydown}
    />
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Esc of whatever is inside) -->
  <aside
    bind:this={root}
    aria-label={t(panel.label)}
    class={cn(
      'flex shrink-0 flex-col overflow-hidden',
      floating
        ? 'absolute inset-y-0 right-0 z-float rounded-lg border border-line-strong surface-ground shadow-pop'
        : 'relative surface-sheet',
    )}
    style:width="{width}px"
    data-measure="panel"
    data-panel={panel.id}
    data-panel-floating={floating || undefined}
    data-island
    data-pane
    data-own-esc
    {onkeydown}
  >
    {#if floating}{@render edge('absolute inset-y-0 left-0')}{/if}
    <!-- Over the view where it is one scroller under it (a glass head), else above it. -->
    <Bar inset="panel" ends over={panel.over} data-measure="panel-header">
      <Tip text={panel.tip?.() ?? ''}>
        {#snippet children({ props })}
          <CutText {...props} text={t(panel.label)} class="font-semibold" data-panel-title />
        {/snippet}
      </Tip>
      {#if Page}<Page {context} />{/if}
      {#if Actions}
        <!-- At the head's end, a gap from what stands before it: the name gives way first. -->
        <span class="ml-auto flex shrink-0" data-panel-actions><Actions {context} /></span>
      {/if}
    </Bar>
    <div class="flex min-h-0 flex-1 flex-col">
      {#key panel.id}
        <View {context} />
      {/key}
    </div>
  </aside>
{/if}
