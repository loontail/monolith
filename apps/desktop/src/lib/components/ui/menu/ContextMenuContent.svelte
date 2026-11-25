<script lang="ts">
  import { ContextMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { overlay } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import { menuPanel } from './look';
  import { PANEL_RADIUS, WINDOW_GAP } from './place';
  import { contentMenu } from './state';

  let { label, children }: { label?: string; children: Snippet } = $props();

  const menu = contentMenu();
</script>

<ContextMenu.Portal>
  <ContextMenu.Content
    collisionPadding={WINDOW_GAP}
    strategy="fixed"
    preventScroll={false}
    aria-label={label}
    class={cn(
      menuPanel,
      'max-h-[min(60vh,var(--bits-context-menu-content-available-height))] w-[230px] origin-(--bits-context-menu-content-transform-origin)',
    )}
    data-overlay="menu"
    data-own-esc
    {@attach overlay('menu', PANEL_RADIUS, menu.close)}
  >
    {@render children()}
  </ContextMenu.Content>
</ContextMenu.Portal>
