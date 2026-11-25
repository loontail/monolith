<script lang="ts">
  // What stays at the bottom of a panel while the rest scrolls under it (the commit block). Its
  // ground is the panel's.
  import { cn } from '$lib/utils';
  import type { StickyFootProps } from './types';

  let { class: className, children, ...rest }: StickyFootProps = $props();
</script>

<div
  data-foot
  class={cn(
    'sticky bottom-0 z-sticky mt-auto grid shrink-0 grid-cols-[minmax(0,1fr)] gap-2.5 surface-own pb-3.5',
    className,
  )}
  {...rest}
>
  {@render children()}
</div>
