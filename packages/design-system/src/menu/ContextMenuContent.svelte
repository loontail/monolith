<script lang="ts">
  import { ContextMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { overlay } from '../base/overlays.svelte';
  import { cn } from '../base/utils';
  import { setFloating } from '../around';
  import { otherPress } from '../other-press';
  import { menuPanel } from './look';
  import { PANEL_RADIUS, WINDOW_GAP } from './place';
  import { menuAround } from './state';
  import { typeahead } from './typeahead';

  /**
   * `long`: a menu whose rows name two branches, and that can be long: as wide as its longest row
   * (230 to 420 px) and as tall as 640 px where the window has the room.
   */
  let { label, long = false, children }: { label?: string; long?: boolean; children: Snippet } = $props();

  const menu = menuAround('Content');
  const find = typeahead();
  setFloating();
</script>

<ContextMenu.Portal>
  <ContextMenu.Content
    collisionPadding={WINDOW_GAP}
    strategy="fixed"
    preventScroll={false}
    onkeydowncapture={find}
    aria-label={label}
    class={cn(
      menuPanel,
      // 60 % of the window, and in a window under 900 px high as much as 540 px where it has the
      // room: the longest menu of a right click (a branch's) stays whole in the smallest window,
      // moved up to fit, instead of hiding its last rows below an edge that does not say so.
      'max-h-[min(var(--space-menu-tall),var(--bits-context-menu-content-available-height))] w-context origin-(--bits-context-menu-content-transform-origin)',
      long &&
        'max-h-[min(var(--space-menu-tallest),var(--bits-context-menu-content-available-height))] w-max min-w-context max-w-menu-lg',
    )}
    data-overlay="menu"
    data-own-esc
    {@attach overlay('menu', PANEL_RADIUS, menu.close)}
    {@attach otherPress(menu.close)}
  >
    {@render children()}
  </ContextMenu.Content>
</ContextMenu.Portal>
