<script lang="ts">
  // The scrolling part of a panel on the right. Under a head that stands over it (`Bar` `over`) it
  // runs to the pane's top and keeps the head's height free over its first row (`--head-room`).
  // With `sections` its labelled groups of rows are sections (`CardList`): they stand 6 px from its
  // sides and the head, 8 apart, a line between two of them (theme.css), the last 6 over its foot;
  // what stands loose between them keeps the panel's 16 px line by its own inset (`mx-2.5`).
  import { cn } from '$lib/utils';
  import { setSections } from './around';
  import type { PanelBodyProps } from './types';

  let {
    ref = $bindable(null),
    sections = false,
    class: className,
    children,
    ...rest
  }: PanelBodyProps = $props();

  // What a page shows in it is made after the body knows which page it is.
  setSections(() => sections);
</script>

<div
  bind:this={ref}
  class={cn(
    'flex min-h-0 flex-1 flex-col overflow-y-auto scroll-pt-(--head-room) has-data-foot:pb-0',
    sections
      ? 'gap-2 px-1.5 pt-[calc(var(--head-room,0px)+--spacing(1.5))] pb-1.5'
      : 'gap-section px-panel pt-[calc(var(--head-room,0px)+--spacing(3.5))] pb-section',
    className,
  )}
  data-panel-body={sections ? 'sections' : undefined}
  {...rest}
>
  {@render children()}
</div>
