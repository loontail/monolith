<script lang="ts">
  import { mergeProps, Popover } from 'bits-ui';
  import { overlay } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import { layerPlace, setFloating } from './around';
  import { focusPressed, giveBack } from './focus';
  import { menuPanel } from './menu/look';
  import { PANEL_RADIUS, steadyAnchor, WINDOW_GAP } from './menu/place';
  import { otherPress } from './other-press';
  import { popoverOf } from './popover-state';
  import type { PopoverContentProps } from './types';

  let {
    width,
    pad = 'list',
    side = 'bottom',
    align = 'start',
    offset = 6,
    alignOffset = 0,
    label,
    initialFocus = 'first',
    anchor = null,
    over,
    boundary = null,
    keep: kept,
    onescape,
    ref = $bindable(null),
    class: className,
    children,
    ...rest
  }: PopoverContentProps = $props();

  const popover = popoverOf();
  const drawnIn = layerPlace();
  setFloating();

  /** The focus stays where it is. */
  let stay = $derived(initialFocus === 'none');
  /**
   * What is not outside it: the field its rows belong to, which keeps the focus, or the button that
   * opens it. Where the focus goes into it, what it hangs from only places it.
   */
  let keep = $derived(kept !== undefined ? kept : stay ? anchor : null);
  /** What places it: what it hangs from, else the box it opens beside, else its trigger; what it hangs
   * from as it stands without its press. */
  let place = $derived(
    anchor
      ? steadyAnchor(anchor)
      : over
        ? { getBoundingClientRect: over }
        : popover.trigger
          ? steadyAnchor(popover.trigger)
          : null,
  );
  let box = $derived(
    width === 'anchor' ? 'width: var(--bits-popover-anchor-width)' : width ? `width: ${width}px` : undefined,
  );
  /** A press outside that closes it: what it pressed gets the focus, where that takes it. */
  let pressed: Node | null = null;

  function enter(e: Event) {
    if (stay) e.preventDefault();
  }

  function leave(e: Event) {
    e.preventDefault();
    const to = pressed;
    pressed = null;
    if (stay) return;
    // The trap held the focus while the press closed it: it goes where the user pressed.
    if (to && focusPressed(to)) return;
    giveBack(ref, popover.back);
  }

  function outside(e: PointerEvent) {
    const at = e.target instanceof Node ? e.target : null;
    if (keep && at && keep.contains(at)) return e.preventDefault();
    pressed = at;
    // bits-ui keeps it open for a press on what it hangs from; here only `keep` does.
    if (anchor && at && anchor.contains(at)) popover.close();
  }
</script>

<Popover.Portal to={drawnIn()}>
  <Popover.Content
    bind:ref
    {side}
    {align}
    {alignOffset}
    sideOffset={offset}
    collisionPadding={WINDOW_GAP}
    collisionBoundary={boundary}
    strategy="fixed"
    customAnchor={place}
    trapFocus={!stay}
    onOpenAutoFocus={enter}
    onCloseAutoFocus={leave}
    onInteractOutside={outside}
    onEscapeKeydown={onescape}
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
            pad === 'list' ? 'flex flex-col' : 'p-3.5 wrap-anywhere select-auto glass:p-3.5',
            className,
          )}
          data-overlay="popover"
          data-own-esc
          {@attach overlay('popover', PANEL_RADIUS, popover.close)}
          {@attach otherPress(popover.close, () => keep)}
        >
          {@render children()}
        </div>
      </div>
    {/snippet}
  </Popover.Content>
</Popover.Portal>
