<script lang="ts">
  // The scrolling part of a panel on the right. Under a head that stands over it (`Bar` `over`) it
  // runs to the pane's top and keeps the head's height free over its first row (`--head-room`).
  import { cn } from '$lib/utils';
  import type { PanelBodyProps } from './types';

  let { ref = $bindable(null), class: className, children, ...rest }: PanelBodyProps = $props();
</script>

<div
  bind:this={ref}
  class={cn(
    'flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto scroll-pt-(--head-room) px-3.5 pt-[calc(var(--head-room,0px)+14px)] pb-[18px] has-data-foot:pb-0',
    className,
  )}
  {...rest}
>
  {@render children()}
</div>
