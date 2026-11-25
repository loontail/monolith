<script lang="ts">
  // A page in the centre: one column, centred.
  import { cn } from '$lib/utils';
  import type { PageBodyProps } from './types';

  let { ref = $bindable(null), width, class: className, children, ...rest }: PageBodyProps = $props();
</script>

<div bind:this={ref} class={cn('min-h-0 flex-1 overflow-y-auto px-[34px] py-[26px]', className)} {...rest}>
  <div class="mx-auto grid grid-cols-[minmax(0,1fr)] gap-[22px]" style="max-width: {width}px">
    {@render children()}
  </div>
</div>
