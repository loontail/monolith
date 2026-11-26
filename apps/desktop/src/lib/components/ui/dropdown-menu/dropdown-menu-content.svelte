<script lang="ts">
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import { overlay } from '$lib/overlays.svelte';
  import { cn, type WithoutChildrenOrChild } from '$lib/utils.js';
  import { PANEL_RADIUS } from '../menu/place';
  import { oldClose } from '../old-close';
  import DropdownMenuPortal from './dropdown-menu-portal.svelte';
  import type { ComponentProps } from 'svelte';

  let {
    ref = $bindable(null),
    sideOffset = 4,
    align = 'start',
    portalProps,
    class: className,
    ...restProps
  }: DropdownMenuPrimitive.ContentProps & {
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof DropdownMenuPortal>>;
  } = $props();

  /** Its root's close: a page that takes the focus closes it (overlays.closeFloating). */
  const close = oldClose();
</script>

<DropdownMenuPortal {...portalProps}>
  <DropdownMenuPrimitive.Content
    bind:ref
    data-slot="dropdown-menu-content"
    data-overlay="menu"
    {@attach overlay('menu', PANEL_RADIUS, close)}
    {sideOffset}
    {align}
    class={cn(
      'z-pop max-h-(--bits-dropdown-menu-content-available-height) min-w-52 origin-(--bits-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-lg border border-line-strong surface-card p-1 text-fg shadow-pop outline-hidden data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98]',
      className,
    )}
    {...restProps}
  />
</DropdownMenuPortal>
