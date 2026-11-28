<script lang="ts">
  // The menu of a submenu, beside its row: the same panel as the menu it opens from, its first row level
  // with the row that opened it. A choice in it closes both.
  import { DropdownMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { overlay } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import { setFloating } from '../around';
  import { otherPress } from '../other-press';
  import { menuPanel } from './look';
  import { PANEL_RADIUS, WINDOW_GAP } from './place';
  import { menuOf } from './state';
  import { typeahead } from './typeahead';

  let { label, children }: { label?: string; children: Snippet } = $props();

  const menu = menuOf('Sub');
  const find = typeahead();
  setFloating();

  /** The panel's padding and border: its first row stands where the row that opened it does. */
  const LEVEL = -7;
</script>

<DropdownMenu.Portal>
  <DropdownMenu.SubContent
    sideOffset={2}
    align="start"
    alignOffset={LEVEL}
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
    data-own-esc
    {@attach overlay('menu', PANEL_RADIUS, menu.close)}
    {@attach otherPress(menu.close)}
  >
    {@render children()}
  </DropdownMenu.SubContent>
</DropdownMenu.Portal>
