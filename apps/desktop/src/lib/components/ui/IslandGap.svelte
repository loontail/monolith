<script lang="ts">
  // The frame between two islands (layout/island.svelte.ts), 8 px with nothing drawn in it: the edge
  // of the column it sizes across its whole width and height, dragged anywhere in it, moved with the
  // arrows, put back with a double click; under the pointer or the keys its line shows in the middle,
  // in the frame's own tone (`line-frame`: clearly seen on Dusk's frame, quiet on Fog's).
  import { ISLAND_GAP } from '$lib/layout/island.svelte';
  import { cn } from '$lib/utils';
  import ResizeHandle from './ResizeHandle.svelte';
  import type { IslandGapProps } from './types';

  let { class: className, onkeydown, ...handle }: IslandGapProps = $props();
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (the keys of the edge inside it) -->
<div class={cn('relative shrink-0', className)} style:width="{ISLAND_GAP}px" data-island-gap {onkeydown}>
  <ResizeHandle {...handle} frame class="absolute inset-y-0 left-0 w-full" />
</div>
