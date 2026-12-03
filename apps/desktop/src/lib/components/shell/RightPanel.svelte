<script lang="ts">
  // The right panel's frame, a pane of the sheet split from the centre by its one line, the sheet's
  // whole height: its head (44, no line at rest) with the panel's name, the page it shows and its own
  // action at its end, and the panel's view under it. The panel buttons stand in the frame row. It
  // stands beside the centre and its terminal; under 1100 px it floats over them, inside the sheet,
  // and a click outside closes it. It is a pane (`data-pane`): its views' scrollers attach
  // `scrollEdge`, which closes what passes under its head with a hairline.
  import { Bar, CutText, ResizeHandle, Tip } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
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
    const room = floating ? content : Math.max(PANEL_WIDTH.min, content - CENTRE);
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

{#if panel}
  {@const View = panel.view}
  {@const Page = panel.page}
  {@const Actions = panel.actions}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Esc of whatever is inside) -->
  <aside
    bind:this={root}
    aria-label={t(panel.label)}
    class={cn(
      'flex shrink-0 flex-col border-l surface-ground',
      floating ? 'absolute inset-y-0 right-0 z-float border-line-strong shadow-pop' : 'relative border-line',
    )}
    style:width="{width}px"
    data-measure="panel"
    data-panel={panel.id}
    data-panel-floating={floating || undefined}
    data-pane
    data-own-esc
    {onkeydown}
  >
    <ResizeHandle
      axis="x"
      reverse
      class="absolute inset-y-0 -left-[3px]"
      label={t('shell.panel.resize')}
      value={width}
      min={PANEL_WIDTH.min}
      {max}
      default={PANEL_WIDTH.default}
      onchange={(width) => layout.setPanelWidth(width, false)}
      onend={(width) => layout.setPanelWidth(width)}
    />
    <Bar inset="panel" data-measure="panel-header">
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
