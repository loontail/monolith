<script lang="ts">
  import { ContextMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { overlay } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import { setFloating } from '../around';
  import { otherPress } from '../other-press';
  import { menuPanel } from './look';
  import { PANEL_RADIUS, WINDOW_GAP } from './place';
  import { menuAround } from './state';
  import { typeahead } from './typeahead';

  let { label, children }: { label?: string; children: Snippet } = $props();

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
      'max-h-[min(60vh,var(--bits-context-menu-content-available-height))] w-[230px] origin-(--bits-context-menu-content-transform-origin)',
    )}
    data-overlay="menu"
    data-own-esc
    {@attach overlay('menu', PANEL_RADIUS, menu.close)}
    {@attach otherPress(menu.close)}
  >
    {@render children()}
  </ContextMenu.Content>
</ContextMenu.Portal>
