<script lang="ts">
  import { Tabs as TabsPrimitive } from 'bits-ui';
  import { cn } from '$lib/utils.js';

  let { ref = $bindable(null), class: className, ...restProps }: TabsPrimitive.TriggerProps = $props();
</script>

<TabsPrimitive.Trigger
  bind:ref
  data-slot="tabs-trigger"
  class={cn(
    "relative inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium whitespace-nowrap text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-40 data-[state=active]:bg-selected data-[state=active]:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
    className,
  )}
  {...restProps}
/>
