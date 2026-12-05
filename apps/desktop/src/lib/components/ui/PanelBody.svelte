<script lang="ts">
  // The scrolling part of a panel on the right. Under a head that stands over it (`Bar` `over`) it
  // runs to the pane's top and keeps the head's height free over its first row (`--head-room`).
  // With `tiles` its labelled groups of rows are tiles (`CardList`): they stand 6 px from its sides
  // and the head, 8 apart, the last 6 over its foot; what stands loose between them keeps the
  // panel's 16 px line by its own inset (`mx-2.5`).
  import { cn } from '$lib/utils';
  import { setTiles } from './around';
  import type { PanelBodyProps } from './types';

  let {
    ref = $bindable(null),
    tiles = false,
    class: className,
    children,
    ...rest
  }: PanelBodyProps = $props();

  // What a page shows in it is made after the body knows which page it is.
  setTiles(() => tiles);
</script>

<div
  bind:this={ref}
  class={cn(
    'flex min-h-0 flex-1 flex-col overflow-y-auto scroll-pt-(--head-room) has-data-foot:pb-0',
    tiles
      ? 'gap-2 px-1.5 pt-[calc(var(--head-room,0px)+6px)] pb-1.5'
      : 'gap-[18px] px-4 pt-[calc(var(--head-room,0px)+14px)] pb-[18px]',
    className,
  )}
  data-panel-body={tiles ? 'tiles' : undefined}
  {...rest}
>
  {@render children()}
</div>
