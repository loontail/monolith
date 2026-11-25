<script lang="ts">
  // The Monolith glyph from the app icon (assets/icon/monolith.svg) without its tile: an
  // isometric slab of three faces, in the current colour. Decoration: the name stands beside it.
  import { cn } from '$lib/utils';
  import type { BrandMarkProps } from './types';

  let { size = 19, class: className }: BrandMarkProps = $props();
</script>

<svg
  class={cn('block shrink-0', className)}
  width={size}
  height={size}
  viewBox="0 0 64 64"
  fill="currentColor"
  aria-hidden="true"
  focusable="false"
>
  <polygon points="32,3 47,10.5 32,18 17,10.5" />
  <polygon points="16,14.5 30.5,21.7 30.5,61 16,53.8" opacity=".75" />
  <polygon points="48,14.5 33.5,21.7 33.5,61 48,53.8" opacity=".42" />
</svg>
