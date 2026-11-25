<script lang="ts">
  import { Tabs as TabsPrimitive } from 'bits-ui';
  import { cn } from '$lib/utils.js';

  let { ref = $bindable(null), class: className, ...restProps }: TabsPrimitive.TriggerProps = $props();
</script>

<TabsPrimitive.Trigger
  bind:ref
  data-slot="tabs-trigger"
  class={cn(
    "relative inline-flex h-7 items-center justify-center gap-1.5 rounded-sm px-2 text-label font-medium whitespace-nowrap text-muted transition-colors focus-inset hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-40 data-[state=active]:bg-selected data-[state=active]:text-fg [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
    className,
  )}
  {...restProps}
/>
