<script lang="ts">
  // A window of Git for a story (`frame: 'bare'`): the frame, and on it the islands the story draws,
  // side by side as the window's row has them. `width` narrows the window (the app's least is 900).
  import type { Snippet } from 'svelte';

  let { width, children }: { width?: number; children: Snippet } = $props();
</script>

<div
  class="flex h-screen gap-2 surface-window p-2"
  style:width={width ? `${width}px` : undefined}
  data-story-window
>
  {@render children()}
</div>
