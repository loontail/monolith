<script lang="ts">
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import { cn } from '$lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    inset,
    variant = 'default',
    ...restProps
  }: DropdownMenuPrimitive.ItemProps & {
    inset?: boolean;
    variant?: 'default' | 'destructive';
  } = $props();
</script>

<DropdownMenuPrimitive.Item
  bind:ref
  data-slot="dropdown-menu-item"
  data-inset={inset}
  data-variant={variant}
  class={cn(
    "group/dropdown-menu-item relative flex h-8 cursor-default items-center gap-2.5 rounded-sm px-2 text-base text-nav outline-hidden select-none data-highlighted:bg-hover data-highlighted:text-fg data-inset:pl-8 data-disabled:pointer-events-none data-disabled:opacity-40 data-[variant=destructive]:text-error data-[variant=destructive]:data-highlighted:bg-error-fill/10 data-[variant=destructive]:data-highlighted:text-error [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted data-[variant=destructive]:[&_svg]:text-error",
    className,
  )}
  {...restProps}
/>
