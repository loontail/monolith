<script lang="ts">
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import { overlay } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils.js';
  import { PANEL_RADIUS } from '../menu/place';
  import { oldClose } from '../old-close';

  let {
    ref = $bindable(null),
    sideOffset = 6,
    class: className,
    ...restProps
  }: DropdownMenuPrimitive.SubContentProps = $props();

  /** The menu's close, with every sub menu: a page that takes the focus closes it. */
  const close = oldClose();
</script>

<DropdownMenuPrimitive.SubContent
  bind:ref
  data-slot="dropdown-menu-sub-content"
  data-overlay="menu"
  {@attach overlay('menu', PANEL_RADIUS, close)}
  {sideOffset}
  class={cn(
    'z-pop min-w-52 origin-(--bits-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-lg border border-line-strong surface-card p-1 text-fg shadow-pop outline-hidden data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98]',
    className,
  )}
  {...restProps}
/>
