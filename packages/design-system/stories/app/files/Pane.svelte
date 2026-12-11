<script lang="ts">
  // The page of a story of the Files panel: the window's frame with the right column's island on
  // it, as wide as the panel stands by default (`width` narrows it), as tall as the page (`height`
  // makes it lower).
  import type { Snippet } from 'svelte';

  let { width, height, children }: { width?: number; height?: number; children: Snippet } = $props();
</script>

<div class="flex h-screen surface-window p-2" data-story-pane>
  <div
    class="relative flex w-pane min-h-0 flex-col overflow-hidden surface-sheet"
    style:width={width ? `${width}px` : undefined}
    style:height={height ? `${height}px` : undefined}
    data-island
    data-pane
  >
    {@render children()}
  </div>
</div>
