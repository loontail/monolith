<script lang="ts">
  // The Monolith glyph from the app icon (assets/icon/monolith.svg) without its tile: an
  // isometric slab of three faces, in the current colour. Decoration: the name stands beside it.
  // Its box is the slab's own (32 by 58 of the icon's 64), so it stands on the edge of what it is in
  // and as far from the name as the gap says, with none of the tile's room around it.
  import { cn } from './base/utils';
  import type { BrandMarkProps } from './types';

  let { size = 19, class: className }: BrandMarkProps = $props();

  /** The slab in the icon's square: from its left face's edge to its right's, its top to its foot. */
  const SLAB = { x: 16, y: 3, w: 32, h: 58 };
</script>

<svg
  class={cn('block shrink-0', className)}
  width={(size * SLAB.w) / SLAB.h}
  height={size}
  viewBox="{SLAB.x} {SLAB.y} {SLAB.w} {SLAB.h}"
  fill="currentColor"
  aria-hidden="true"
  focusable="false"
>
  <polygon points="32,3 47,10.5 32,18 17,10.5" />
  <polygon points="16,14.5 30.5,21.7 30.5,61 16,53.8" opacity=".75" />
  <polygon points="48,14.5 33.5,21.7 33.5,61 48,53.8" opacity=".42" />
</svg>
