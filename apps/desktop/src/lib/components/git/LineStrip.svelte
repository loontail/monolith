<script lang="ts">
  // The line strip under a diff's or a conflict's header in the Git tab (docs/design/redesign/git.md 2.7,
  // 2.10): its small buttons at the right end. Where they have no room they take a second row, never the
  // space of the column beside it.
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();
</script>

<div
  class="flex min-h-[39px] min-w-0 shrink-0 flex-wrap items-center justify-end-safe gap-2 border-b border-line surface-card px-3.5 py-1.5"
  data-measure="git-linebar"
  data-git-linebar
>
  {@render children()}
</div>
