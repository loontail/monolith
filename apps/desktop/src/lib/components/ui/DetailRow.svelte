<script lang="ts">
  // The unfolded part of the row above it.
  import { cn } from '$lib/utils';
  import type { DetailRowProps } from './types';

  let { class: className, children, ...rest }: DetailRowProps = $props();
</script>

<div
  data-attached
  class={cn(
    'grid grid-cols-[minmax(0,1fr)] gap-[11px] surface-detail pt-[11px] pr-[13px] pb-3 pl-10 text-label',
    className,
  )}
  {...rest}
>
  {@render children()}
</div>
