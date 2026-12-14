<script lang="ts">
  // The page of a story of a tab's view: the window's frame with the view's island on it, as wide as
  // `width` (the whole page when not given), and an island of the right column beside it where
  // `beside` is given.
  import type { Snippet } from 'svelte';

  let { width, beside, children }: { width?: number; beside?: Snippet; children: Snippet } = $props();
</script>

<div class="flex h-screen gap-2 surface-window p-2" data-story-sheet>
  <div
    class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden surface-sheet"
    style:max-width={width ? `${width}px` : undefined}
    data-island
  >
    {@render children()}
  </div>
  {#if beside}
    <div class="relative flex w-pane min-h-0 flex-col overflow-hidden surface-sheet" data-island data-pane>
      {@render beside()}
    </div>
  {/if}
</div>
