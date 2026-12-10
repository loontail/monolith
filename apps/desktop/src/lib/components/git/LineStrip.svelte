<script lang="ts">
  // The line strip under a diff's or a conflict's header in the Git tab: its small buttons at the right
  // end, 6 over and under them and its line under it: 39 high. Where they have no room they take a
  // second row, never the space of the column beside it.
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();
</script>

<div
  class="flex min-w-0 shrink-0 flex-wrap items-center justify-end-safe gap-2 border-b border-line surface-card py-1.5 pr-4 pl-glyph"
  data-measure="git-linebar"
  data-git-linebar
>
  {@render children()}
</div>
