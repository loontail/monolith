<script lang="ts">
  import { cn, type WithElementRef } from '$lib/utils.js';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    ref = $bindable(null),
    class: className,
    children,
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLElement>> = $props();
</script>

<kbd
  bind:this={ref}
  data-slot="kbd"
  class={cn(
    'pointer-events-none inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-xs border border-line bg-hover px-1 font-sans text-caption leading-none font-medium text-muted select-none',
    className,
  )}
  {...restProps}
>
  {@render children?.()}
</kbd>
