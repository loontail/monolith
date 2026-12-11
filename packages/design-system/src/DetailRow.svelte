<script lang="ts">
  // The unfolded part of the row above it, its lines in from the left where the row's name is.
  import { cn } from './base/utils';
  import type { DetailRowProps } from './types';

  let { class: className, children, ...rest }: DetailRowProps = $props();
</script>

<div
  data-attached
  class={cn('grid grid-cols-[minmax(0,1fr)] gap-3 surface-detail px-card-in py-3 text-label', className)}
  {...rest}
>
  {@render children()}
</div>
