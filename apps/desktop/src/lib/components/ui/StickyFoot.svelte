<script lang="ts">
  // What stays at the bottom of a panel while the rest scrolls under it (the commit block). Its
  // ground is the panel's. It ends 12 px over the panel's foot, as the plates under a chat's composer
  // do over the sheet's, so the two stand on one line side by side.
  import { cn } from '$lib/utils';
  import type { StickyFootProps } from './types';

  let { class: className, children, ...rest }: StickyFootProps = $props();
</script>

<div
  data-foot
  class={cn(
    'sticky bottom-0 z-sticky mt-auto grid shrink-0 grid-cols-[minmax(0,1fr)] gap-2.5 surface-own pb-3',
    className,
  )}
  {...rest}
>
  {@render children()}
</div>
