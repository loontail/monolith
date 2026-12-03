<script lang="ts">
  // One island of the window's row (layout/island.svelte.ts): a rounded sheet on the frame, a column
  // of a view or the right panel, as high as the row, its pane's head at its top. Parted from the
  // frame by tone, in Fog by the sheet's ring and soft shadow too, under forced colours by its own
  // outline (`surface-sheet`). A view's main island (`main`) has the terminal in its foot while it is
  // open: its content ends over it, where the shell puts the terminal (`--terminal-room`). One whose
  // foot is a page's native view (`native`), which no corner of the page's can round, has square
  // corners there. What it holds stays mounted whichever it is.
  //
  // One that may be split (`split`) draws a part of its view that asks for it (IslandSide) as an
  // island of its own beside it, as high, the frame between the two the part's edge: it is then two
  // sheets on the frame, the view's own still where it was, and while it is the main one on screen
  // (`shown`) it says where its sheet stands, so the terminal stands in that one's foot alone.
  import { untrack } from 'svelte';
  import { ISLAND_GAP, islands } from '$lib/layout/island.svelte';
  import { cn } from '$lib/utils';
  import IslandGap from './IslandGap.svelte';
  import { IslandRoom, provideIslandRoom, type SideRequest } from './sideRoom.svelte';
  import type { IslandProps } from './types';

  let {
    main = false,
    native = false,
    split = false,
    shown = true,
    class: className,
    children,
    ...rest
  }: IslandProps = $props();

  // Whether it may be split is its own from the start; an island under it that is not split hides it.
  const room = new IslandRoom();
  provideIslandRoom(untrack(() => split) ? room : undefined);

  let side = $derived(split ? room.side : null);
  /** The most the side may take: the room less the frame between and what the view keeps. */
  let most = $derived(
    side ? Math.min(side.edge.most, Math.max(side.edge.min, room.width - ISLAND_GAP - side.rest)) : 0,
  );
  let width = $derived(side ? side.width(most) : 0);

  // The view's sheet stands after the side's (or before it): the terminal stands in its foot.
  $effect(() => {
    if (!side || !main || !shown) return;
    const taken = width + ISLAND_GAP;
    return islands.claim(side.at === 'start' ? { left: taken, right: 0 } : { left: 0, right: taken });
  });
</script>

{#snippet part(side: SideRequest)}
  <div
    class="relative flex min-h-0 shrink-0 flex-col overflow-hidden surface-sheet"
    style:width="{width}px"
    data-island
    data-island-side
  >
    {@render side.body()}
  </div>
{/snippet}

{#snippet edge(side: SideRequest)}
  <IslandGap
    axis="x"
    reverse={side.at === 'end'}
    label={side.edge.label}
    value={width}
    min={side.edge.min}
    max={Math.max(side.edge.min, most)}
    default={side.edge.default}
    onchange={side.edge.onchange}
    onend={side.edge.onend}
    onreset={side.edge.onreset}
    {...side.edge.data}
  />
{/snippet}

<div
  class={cn(
    'relative flex min-h-0 min-w-0',
    side ? 'flex-row' : 'flex-col overflow-hidden surface-sheet',
    native && !side && 'rounded-b-none',
    className,
  )}
  bind:clientWidth={room.width}
  data-island={side ? undefined : ''}
  data-island-main={main && !side ? '' : undefined}
  data-island-split={side ? side.at : undefined}
  data-native={native || undefined}
  {...rest}
>
  {#if side?.at === 'start'}{@render part(side)}{@render edge(side)}{/if}
  <!-- The view's own sheet while a part stands beside it; what it holds never moves. -->
  <div
    class={cn(
      'relative flex min-h-0 min-w-0 flex-1 flex-col',
      side && 'overflow-hidden surface-sheet',
      native && side && 'rounded-b-none',
    )}
    data-island={side ? '' : undefined}
    data-island-main={main && side ? '' : undefined}
    data-island-view={side ? '' : undefined}
  >
    <div class={cn('flex min-h-0 flex-1 flex-col', main && 'mb-(--terminal-room,0px)')} data-island-body>
      {@render children()}
    </div>
  </div>
  {#if side?.at === 'end'}{@render edge(side)}{@render part(side)}{/if}
</div>
