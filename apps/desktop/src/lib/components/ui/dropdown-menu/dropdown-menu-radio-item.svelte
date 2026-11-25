<script lang="ts">
  // One of a group of which one is picked (`menuitemradio`): its words, then the check while it is
  // the one.
  import Check from '@lucide/svelte/icons/check';
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { cn, type WithoutChildrenOrChild } from '$lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    children: childrenProp,
    ...restProps
  }: WithoutChildrenOrChild<DropdownMenuPrimitive.RadioItemProps> & {
    children?: Snippet;
  } = $props();
</script>

<DropdownMenuPrimitive.RadioItem
  bind:ref
  data-slot="dropdown-menu-radio-item"
  class={cn(
    'relative flex min-h-8 cursor-default items-center gap-2.5 rounded-sm px-2 py-1.5 text-base text-nav outline-hidden select-none data-highlighted:bg-hover data-highlighted:text-fg data-disabled:pointer-events-none data-disabled:opacity-40 data-[state=checked]:text-fg [&_svg]:pointer-events-none [&_svg]:shrink-0',
    className,
  )}
  {...restProps}
>
  {#snippet children({ checked })}
    {@render childrenProp?.()}
    {#if checked}<Check class="size-4 text-fg" aria-hidden="true" />{/if}
  {/snippet}
</DropdownMenuPrimitive.RadioItem>
