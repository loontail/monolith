<script lang="ts">
  // The field of signs under New chat's page (glyphView.ts): a canvas over its parent's whole box,
  // under what the parent holds, taking no input; the parent's pointer is what it follows. `hole`
  // is where the page's words stand, which it keeps clear.
  import { untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { win } from '$lib/stores';
  import type { Hole } from './glyphs';
  import { GlyphView } from './glyphView';

  let { hole = null }: { hole?: Hole | null } = $props();

  let canvas = $state<HTMLCanvasElement | null>(null);
  let view = $state.raw<GlyphView | null>(null);

  $effect(() => {
    const el = canvas;
    const host = el?.parentElement;
    if (!el || !host) return;
    return untrack(() => {
      const made = new GlyphView(el, host);
      made.setStill(prefersReducedMotion.current);
      made.setWindow(win.visible, win.focused);
      made.setHole(hole);
      view = made;
      return made.start();
    });
  });
  $effect(() => view?.setHole(hole));
  $effect(() => view?.setStill(prefersReducedMotion.current));
  $effect(() => view?.setWindow(win.visible, win.focused));
</script>

<canvas
  bind:this={canvas}
  class="pointer-events-none absolute inset-0 size-full text-fg"
  aria-hidden="true"
  data-glyph-field
></canvas>
