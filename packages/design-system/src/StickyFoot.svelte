<script lang="ts">
  // What stays at the bottom of a panel while the rest scrolls under it (the commit block). Its
  // ground is the panel's. It ends 16 px over the panel's foot, as far as from its sides, so what
  // stands in its corners (the commit button and its chevron) stands as far from both edges; the
  // plates under a chat's composer end as far over the sheet's, so the two stand on one line side by
  // side. Where its pane is too short to keep it (`flow`) it scrolls with the rest, clear as all that
  // scrolls is: nothing passes under it there.
  import { cn } from './base/utils';
  import type { StickyFootProps } from './types';

  let { flow = false, class: className, children, ...rest }: StickyFootProps = $props();
</script>

<div
  data-foot
  class={cn(
    'mt-auto grid shrink-0 grid-cols-[minmax(0,1fr)] gap-2.5 pb-4',
    !flow && 'sticky bottom-0 z-sticky surface-own',
    className,
  )}
  {...rest}
>
  {@render children()}
</div>
