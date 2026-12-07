<script lang="ts">
  // The menu of a submenu, beside its row: the same panel as the menu it opens from, its first row level
  // with the row that opened it. Under glass it stands 4 px clear of that panel, their rims and shadows
  // apart; with the system's edges (forced colours) it lies over that panel's edge as ever. A choice in
  // it closes both.
  import { DropdownMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { overlay } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import { setFloating } from '../around';
  import { otherPress } from '../other-press';
  import { instantMenus, menuPanel } from './look';
  import { PANEL_RADIUS, WINDOW_GAP } from './place';
  import { menuOf, subOf } from './state';
  import { typeahead } from './typeahead';

  let { label, children }: { label?: string; children: Snippet } = $props();

  const menu = menuOf('Sub');
  const sub = subOf();
  const find = typeahead();
  setFloating();

  /** Px between the panel it opens from and it, where the panels have no edge of their own. */
  const CLEAR = 4;

  /**
   * How far a row stands into the panel (its padding and border; this panel's are the same): this
   * panel's first row is level with the row that opened it, and its edge that far from that row.
   */
  let place = $derived.by(() => {
    if (!sub.panel) return { level: 0, side: 2 };
    const style = getComputedStyle(sub.panel);
    const edge = parseFloat(style.borderTopWidth) || 0;
    const inset = parseFloat(style.paddingTop) + edge;
    return { level: -inset, side: edge > 0 ? 2 : inset + CLEAR };
  });
</script>

<DropdownMenu.Portal>
  <DropdownMenu.SubContent
    sideOffset={place.side}
    align="start"
    alignOffset={place.level}
    collisionPadding={WINDOW_GAP}
    strategy="fixed"
    onkeydowncapture={find}
    aria-label={label}
    class={cn(
      menuPanel,
      'max-h-[min(60vh,var(--bits-menu-content-available-height))] origin-(--bits-menu-content-transform-origin)',
      menu.look === 'context' && 'w-[230px]',
    )}
    data-overlay="menu"
    data-instant={instantMenus() || undefined}
    data-own-esc
    {@attach overlay('menu', PANEL_RADIUS, menu.close)}
    {@attach otherPress(menu.close)}
  >
    {@render children()}
  </DropdownMenu.SubContent>
</DropdownMenu.Portal>
