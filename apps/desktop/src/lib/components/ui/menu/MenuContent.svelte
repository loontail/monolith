<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import { tick } from 'svelte';
  import { overlay } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import { layerPlace, setFloating } from '../around';
  import { otherPress } from '../other-press';
  import type { MenuContentProps } from '../types';
  import { instantMenus, menuPanel } from './look';
  import { heightOfPicks, PANEL_RADIUS, steadyAnchor, WINDOW_GAP } from './place';
  import { menuAround } from './state';
  import { typeahead } from './typeahead';

  let {
    width,
    at,
    over,
    maxPicks,
    side = 'bottom',
    align = 'start',
    offset = 6,
    alignOffset = 0,
    label,
    focusBack,
    class: className,
    children,
  }: MenuContentProps = $props();

  const menu = menuAround('Content');
  // A point to open at, as the floating layer measures an element, or a box; else at its trigger, as
  // it stands without its press.
  let anchor = $derived(
    at
      ? { getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) }
      : over
        ? { getBoundingClientRect: over }
        : menu.trigger
          ? steadyAnchor(menu.trigger)
          : undefined,
  );
  const find = typeahead();
  const drawnIn = layerPlace();
  setFloating();

  let panel = $state<HTMLElement | null>(null);
  /** Px, where it has more rows than it may show. */
  let height = $state<number>();
  /** Opened by the pointer on what is picked: that row has the focus, but is not lit until a key or the pointer moves. */
  let quiet = $state(false);

  let box = $derived(
    [
      width === undefined ? '' : `width: ${width}px`,
      `max-height: min(${height === undefined ? '' : `${height}px, `}60vh, var(--bits-dropdown-menu-content-available-height))`,
    ]
      .filter(Boolean)
      .join('; '),
  );

  function measure(): void {
    if (panel && maxPicks !== undefined) height = heightOfPicks(panel, maxPicks);
  }

  $effect(() => {
    if (!panel || maxPicks === undefined) return;
    const frame = requestAnimationFrame(measure);
    const changes = new MutationObserver(measure);
    changes.observe(panel, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      changes.disconnect();
    };
  });

  /** The focus goes to what is picked, and that into the middle of what is seen of the rows. */
  async function goToPick(): Promise<void> {
    if (!menu.open || !panel) return;
    measure();
    await tick();
    const row =
      panel.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]') ??
      panel.querySelector<HTMLElement>('[role^="menuitem"]:not([data-disabled])');
    (row ?? panel).focus({ preventScroll: true });
    if (!row) return;
    // Only the menu scrolls, not what is under it; a menu whose rows scroll in a part of it
    // (`data-menu-scroll`), that part.
    const scroller = row.closest<HTMLElement>('[data-menu-scroll]') ?? panel;
    const [box, at] = [scroller.getBoundingClientRect(), row.getBoundingClientRect()];
    scroller.scrollTop += at.top + at.height / 2 - (box.top + box.height / 2);
  }

  /**
   * A menu that picks opens on what is picked. In the next frame it has its place and its height,
   * and the press that opened it, which would take the focus back, is over.
   */
  function enter(event: Event): void {
    if (menu.kind !== 'pick') return;
    event.preventDefault();
    quiet = menu.byPointer;
    requestAnimationFrame(() => void goToPick());
  }

  function keys(event: KeyboardEvent): void {
    quiet = false;
    find(event);
  }

  /**
   * The focus once it closed: back where it was, unless the caller gives it to what a pick showed. A
   * press outside, also on the trigger, closes the menu and leaves the focus nowhere: the trigger
   * takes it.
   */
  function leave(event: Event): void {
    if (focusBack?.() === false) {
      event.preventDefault();
      return;
    }
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (!menu.open && (at === null || at === document.body)) menu.trigger?.focus({ preventScroll: true });
    });
  }
</script>

<DropdownMenu.Portal to={drawnIn()}>
  <DropdownMenu.Content
    bind:ref={panel}
    {side}
    {align}
    {alignOffset}
    sideOffset={offset}
    customAnchor={anchor}
    collisionPadding={WINDOW_GAP}
    strategy="fixed"
    preventScroll={false}
    onkeydowncapture={keys}
    onpointermove={() => (quiet = false)}
    onOpenAutoFocus={enter}
    onCloseAutoFocus={leave}
    aria-label={label}
    aria-labelledby={label === undefined ? menu.trigger?.id || undefined : undefined}
    class={cn(menuPanel, 'origin-(--bits-dropdown-menu-content-transform-origin)', className)}
    style={box}
    data-overlay="menu"
    data-instant={instantMenus() || undefined}
    data-quiet={quiet || undefined}
    data-own-esc
    {@attach overlay('menu', PANEL_RADIUS, menu.close)}
    {@attach otherPress(menu.close)}
  >
    {@render children()}
  </DropdownMenu.Content>
</DropdownMenu.Portal>
