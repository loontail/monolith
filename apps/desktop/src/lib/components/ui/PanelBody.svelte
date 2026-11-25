<script lang="ts">
  // The scrolling part of a panel on the right.
  import { cn } from '$lib/utils';
  import type { PanelBodyProps } from './types';

  let { ref = $bindable(null), class: className, children, ...rest }: PanelBodyProps = $props();
</script>

<div
  bind:this={ref}
  class={cn(
    'flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto px-3.5 pt-3.5 pb-[18px] has-data-foot:pb-0',
    className,
  )}
  {...rest}
>
  {@render children()}
</div>
