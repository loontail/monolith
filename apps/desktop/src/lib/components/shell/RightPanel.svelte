<script lang="ts">
  // The right column's frame, the last island of the row (layout/island.svelte.ts): a rounded sheet
  // of its own on the frame beside the view's islands, 8 px of the frame between them and no line,
  // the row's whole height: its head (44, a line at its foot) with the pane's name, the page it shows and
  // its own action at its end, and the pane's view under it; a pane that draws its own head (Git's
  // Commit details) has its view alone. One column beside every tab that has it, as wide in each
  // (`layout.panelSize`); the buttons stand in the frame row. Its edge is that gap (IslandGap):
  // dragged anywhere across it, or moved with the arrows; a double click gives it the content's width
  // again. Where it has no room beside the view (a window under 1100 px, Git short of room for its
  // graph) it floats over the view's right side, an island with its shadow, and a click outside closes
  // it, but on what drives it (`data-panel-drives`: Git's graph rows and refs, the whole Git tab
  // while it gives the column room beside its graph) and on the tabs. Every pane is an
  // island, Files too: under glass a card with the islands' rim, their light along its top and their
  // shadow on the frame. The floating one slides in from the window's edge as it opens (not as a tab
  // or the window turns an open column into one) and back out past it as it closes (moved, never
  // faded: a frost under a parent fading sees nothing); a pane chosen in place of another comes up in
  // its place briefly. A chat beside the row's column as it opens or closes there glides its column
  // to its new place rather than jump (chat/columnGlide.ts). It is a pane (`data-pane`): its views'
  // scrollers attach `scrollEdge`, which closes what passes under its head with a hairline. Over a
  // view that is one scroller right under it (Agents, Context) the head is glass: it stands over the
  // scroller, which runs to the column's top under it (`over` in the registry). Esc goes back to the
  // pane's button, beside Git to the graph's rows; F6 there goes round Git's parts as in the tab.
  import { onMount, untrack } from 'svelte';
  import type { TransitionConfig } from 'svelte/transition';
  import { Bar, Crumbs, CutText, IslandGap, ResizeHandle, Tip } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { ISLAND_GAP } from '@monolith/design-system/islands';
  import { easeAway, panelOutMs } from '@monolith/design-system/motion';
  import { PANEL_WIDTH } from '$lib/stores/layout.svelte';
  import { cn } from '@monolith/design-system/utils';
  import { panelMoved } from '../chat/columnGlide';
  import { cycleGit } from '../git/cycle';
  import { focusPanelButton, panelContext } from './panel';
  import { columnEntry } from './registry';

  let { floating = false }: { floating?: boolean } = $props();
  const t = i18n.t;

  // Opened or closed in the row of islands (not floating over the view), it moves what stands beside
  // it: a chat's column glides. A column that comes to float as the window narrows moves nothing.
  onMount(() => {
    if (!untrack(() => floating)) panelMoved();
    return () => {
      if (!floating) panelMoved();
    };
  });

  let root: HTMLElement | undefined = $state();
  let context = $derived(panelContext());
  let panel = $derived(columnEntry(layout.panelShown));
  let place = $derived(layout.place);

  /**
   * It came floating just now and slides in (`float-in`) until it stands: once, as it opens. An open
   * column that comes to float (a tab or the window changed under it, the column being one for every
   * tab) is there already.
   */
  let arriving = $state(untrack(() => floating));
  function arrived(event: AnimationEvent): void {
    if (event.target === root && event.animationName === 'float-in') arriving = false;
  }
  // Docked before its slide ended (the tab changed under it), it stands already.
  $effect(() => {
    if (!floating) arriving = false;
  });

  /** The floating column slides out past the window's edge as it closes; one beside the view goes at once. */
  function slideOut(_: Element, { floating }: { floating: boolean }): TransitionConfig {
    return {
      duration: floating ? panelOutMs() : 0,
      easing: easeAway,
      css: (_t, u) => `translate: calc(${u} * (100% + 8px)) 0`,
    };
  }

  /** The centre keeps a chat's least width beside it. */
  const CENTRE = 360;
  let max = $derived.by(() => {
    const content = layout.contentWidth;
    if (content === 0) return PANEL_WIDTH.max;
    const room = floating ? content : Math.max(PANEL_WIDTH.min, content - CENTRE - ISLAND_GAP);
    return Math.min(PANEL_WIDTH.max, room);
  });
  let width = $derived(layout.panelSize);
  /** What a double click on the edge puts back: the width the content gives it. */
  let auto = $derived(layout.panelAuto(layout.contentWidth));
  /** An edge let go where the content would put it is not kept: the column follows the window again. */
  const keep = (to: number) => layout.setPanelWidth(to === auto ? null : to);

  /**
   * Where the focus goes back to from the column in Git, in the tab on screen: the graph's rows, or
   * the first control of a file standing in their place.
   */
  function returnPlace(): HTMLElement | null {
    const all = document.querySelectorAll<HTMLElement>('[data-column-return]');
    const place = [...all].find((el) => !el.closest('[inert]'));
    if (!place || place.tabIndex >= 0) return place ?? null;
    return place.querySelector<HTMLElement>('[tabindex="0"], button:not(:disabled), textarea');
  }

  // Esc goes back to the pane's button, beside Git to the graph, and closes a floating column; it
  // never reaches the chat. F6 beside Git goes on round the tab's parts as in the tab: the refs, the
  // graph, the column (Shift+F6 the other way).
  function onkeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
    if (event.key === 'F6' && plain && place === 'git' && cycleGit(event.shiftKey ? -1 : 1)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const back = place === 'git' ? returnPlace() : null;
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    const id = panel?.id ?? layout.panelToggled;
    if (floating) layout.closePanel();
    if (back) back.focus();
    else void focusPanelButton(id);
  }

  // Outside a floating column: anything but its own menus and dialogs, the panel buttons in the frame
  // row, which open and close it themselves, what drives what it shows, and the tabs: a tab the
  // pointer switches to has it as Ctrl+Tab's does, the column being one for every tab.
  function onpointerdown(event: PointerEvent): void {
    const target = event.target;
    if (!floating || !(target instanceof Element) || root?.contains(target)) return;
    if (
      target.closest(
        '[data-overlay], [role="dialog"], [role="menu"], [role="listbox"], [data-notices], [data-panel-button], [data-panel-drives], [data-tab-strip]',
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
    default={auto}
    onchange={(width) => layout.setPanelWidth(width, false)}
    onend={keep}
    onreset={() => layout.setPanelWidth(null)}
  />
{/snippet}

{#if panel}
  {@const View = panel.view}
  {@const Page = panel.page}
  {@const Actions = panel.actions}
  {@const End = panel.end}
  {#if !floating}
    <!-- The frame between the islands, the column's edge across its width; Esc on it as in the column. -->
    <IslandGap
      axis="x"
      reverse
      label={t('shell.panel.resize')}
      value={width}
      min={PANEL_WIDTH.min}
      {max}
      default={auto}
      onchange={(width) => layout.setPanelWidth(width, false)}
      onend={keep}
      onreset={() => layout.setPanelWidth(null)}
      {onkeydown}
    />
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Esc of whatever is inside) -->
  <aside
    bind:this={root}
    out:slideOut|global={{ floating }}
    aria-label={t(panel.label)}
    class={cn(
      'flex shrink-0 flex-col overflow-hidden',
      floating
        ? 'absolute inset-y-0 right-0 z-float rounded-lg border border-line-strong surface-ground shadow-pop corner-lg'
        : 'relative surface-sheet',
      floating && arriving && 'float-in',
    )}
    style:width="{width}px"
    data-measure="panel"
    data-panel={panel.id}
    data-panel-place={place}
    data-panel-floating={floating || undefined}
    data-island
    data-pane
    data-own-esc
    {onkeydown}
    onanimationend={arrived}
  >
    {#if floating}{@render edge('absolute inset-y-0 left-0')}{/if}
    {#if !panel.ownHead}
      <!-- Over the view where it is one scroller under it (a glass head), else above it. -->
      <Bar inset="panel" ends over={panel.over} class="@container/head" data-measure="panel-header">
        <!-- The pane's name, whole, then the page or thing it shows ("Context / Loaded"), on one
             baseline; what stands at its end before its actions takes the rest from there. -->
        <Crumbs class={End ? 'grow' : undefined}>
          <Tip text={panel.tip?.() ?? ''}>
            {#snippet children({ props })}
              <CutText {...props} text={t(panel.label)} class="shrink-0 font-semibold" data-panel-title />
            {/snippet}
          </Tip>
          {#if Page}<Page {context} />{/if}
        </Crumbs>
        {#if End}<End {context} />{/if}
        {#if Actions}
          <!-- At the head's end, a gap from what stands before it: the name gives way first. -->
          <span class="ml-auto flex shrink-0" data-panel-actions><Actions {context} /></span>
        {/if}
      </Bar>
    {/if}
    <!-- Another pane's view comes up briefly in the place of the last (`pane-in`). -->
    {#key panel.id}
      <div class="flex min-h-0 flex-1 flex-col pane-in" data-panel-body>
        <View {context} />
      </div>
    {/key}
  </aside>
{/if}
