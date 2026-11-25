<script lang="ts">
  import { mergeProps, Popover } from 'bits-ui';
  import { overlay } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import { giveBack } from './focus';
  import { menuPanel } from './menu/look';
  import { PANEL_RADIUS, WINDOW_GAP } from './menu/place';
  import { popoverOf } from './popover-state';
  import type { PopoverContentProps } from './types';

  let {
    width,
    pad = 'list',
    side = 'bottom',
    align = 'start',
    offset = 4,
    alignOffset = 0,
    label,
    initialFocus = 'first',
    anchor = null,
    ref = $bindable(null),
    class: className,
    children,
    ...rest
  }: PopoverContentProps = $props();

  const popover = popoverOf();

  /** The focus stays where it is. */
  let stay = $derived(initialFocus === 'none');
  let box = $derived(
    width === 'anchor' ? 'width: var(--bits-popover-anchor-width)' : width ? `width: ${width}px` : undefined,
  );

  function enter(e: Event) {
    if (stay) e.preventDefault();
  }

  function leave(e: Event) {
    e.preventDefault();
    if (!stay) giveBack(ref, popover.back);
  }

  function outside(e: PointerEvent) {
    // What it hangs from is not outside it: a field that the rows belong to.
    if (anchor && e.target instanceof Node && anchor.contains(e.target)) e.preventDefault();
  }
</script>

<Popover.Portal>
  <Popover.Content
    bind:ref
    {side}
    {align}
    {alignOffset}
    sideOffset={offset}
    collisionPadding={WINDOW_GAP}
    strategy="fixed"
    customAnchor={anchor}
    trapFocus={!stay}
    onOpenAutoFocus={enter}
    onCloseAutoFocus={leave}
    onInteractOutside={outside}
    style={box}
  >
    {#snippet child({ props, wrapperProps })}
      <div {...wrapperProps}>
        <div
          {...mergeProps(props, rest)}
          role="dialog"
          aria-label={label}
          class={cn(
            menuPanel,
            'max-h-(--bits-popover-content-available-height) origin-(--bits-popover-content-transform-origin)',
            pad === 'list' ? 'flex flex-col' : 'p-3.5 wrap-anywhere select-auto',
            className,
          )}
          data-overlay="popover"
          data-own-esc
          {@attach overlay('popover', PANEL_RADIUS, popover.close)}
        >
          {@render children()}
        </div>
      </div>
    {/snippet}
  </Popover.Content>
</Popover.Portal>
