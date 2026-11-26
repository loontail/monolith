<script lang="ts">
  import { Popover as PopoverPrimitive } from 'bits-ui';
  import { overlay } from '$lib/overlays.svelte';
  import { cn, type WithoutChildrenOrChild } from '$lib/utils.js';
  import { PANEL_RADIUS } from '../menu/place';
  import { oldClose } from '../old-close';
  import PopoverPortal from './popover-portal.svelte';
  import type { ComponentProps } from 'svelte';

  let {
    ref = $bindable(null),
    class: className,
    sideOffset = 4,
    align = 'center',
    portalProps,
    ...restProps
  }: PopoverPrimitive.ContentProps & {
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof PopoverPortal>>;
  } = $props();

  /** Its root's close: a page that takes the focus closes it (overlays.closeFloating). */
  const close = oldClose();
</script>

<PopoverPortal {...portalProps}>
  <PopoverPrimitive.Content
    bind:ref
    data-slot="popover-content"
    data-overlay="popover"
    {@attach overlay('popover', PANEL_RADIUS, close)}
    {sideOffset}
    {align}
    class={cn(
      'z-pop flex w-80 origin-(--bits-popover-content-transform-origin) flex-col rounded-lg border border-line-strong surface-card text-base text-fg shadow-pop outline-hidden data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98]',
      className,
    )}
    {...restProps}
  />
</PopoverPortal>
