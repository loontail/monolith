<script lang="ts">
  // One island of the window for a part of Git (`frame: 'bare'`): the frame round it and the island
  // the part stands in, at its top as in the window. `width`: the island's (the right column's 392,
  // a narrow graph's); without it the window's. `padded`: the part stands 24 px in (a part that is no
  // pane: a banner, a card).
  import type { Snippet } from 'svelte';
  import GitWindow from './GitWindow.svelte';

  let { width, padded = false, children }: { width?: number; padded?: boolean; children: Snippet } = $props();
</script>

<GitWindow>
  <div
    class={[
      'relative flex min-h-0 min-w-0 flex-col overflow-hidden surface-sheet',
      width === undefined && 'flex-1',
      padded && 'gap-4 p-6',
    ]}
    style:width={width === undefined ? undefined : `${width}px`}
    data-island
    data-pane
  >
    {@render children()}
  </div>
</GitWindow>
