<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import { tick } from 'svelte';
  import { overlay } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import type { MenuContentProps } from '../types';
  import { menuPanel } from './look';
  import { PANEL_RADIUS, WINDOW_GAP } from './place';
  import { contentMenu } from './state';
  import { typeahead } from './typeahead';

  let {
    width,
    maxHeight,
    side = 'bottom',
    align = 'start',
    offset = 4,
    alignOffset = 0,
    label,
    class: className,
    children,
  }: MenuContentProps = $props();

  const menu = contentMenu();
  const find = typeahead();

  let panel = $state<HTMLElement | null>(null);

  let box = $derived(
    [
      width === undefined ? '' : `width: ${width}px`,
      `max-height: min(${maxHeight === undefined ? '60vh' : `${maxHeight}px`}, var(--bits-dropdown-menu-content-available-height))`,
    ]
      .filter(Boolean)
      .join('; '),
  );

  /** A menu that picks opens on what is picked. */
  async function enter(e: Event) {
    if (menu.kind !== 'pick') return;
    e.preventDefault();
    await tick();
    const row =
      panel?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]') ??
      panel?.querySelector<HTMLElement>('[role^="menuitem"]:not([data-disabled], [aria-disabled="true"])');
    (row ?? panel)?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: 'nearest' });
  }
</script>

<DropdownMenu.Portal>
  <DropdownMenu.Content
    bind:ref={panel}
    {side}
    {align}
    {alignOffset}
    sideOffset={offset}
    collisionPadding={WINDOW_GAP}
    strategy="fixed"
    preventScroll={false}
    onkeydowncapture={find}
    onOpenAutoFocus={enter}
    aria-label={label}
    class={cn(menuPanel, 'origin-(--bits-dropdown-menu-content-transform-origin)', className)}
    style={box}
    data-overlay="menu"
    data-own-esc
    {@attach overlay('menu', PANEL_RADIUS, menu.close)}
  >
    {@render children()}
  </DropdownMenu.Content>
</DropdownMenu.Portal>
