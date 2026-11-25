<script lang="ts">
  // The line strip under a diff's or a conflict's header in the Git tab (docs/design/redesign/git.md 2.7,
  // 2.10): its small buttons at the right end.
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();
</script>

<div
  class="flex min-h-[39px] shrink-0 items-center justify-end gap-1.5 border-b border-line surface-card px-3.5 py-1.5"
  data-measure="git-linebar"
  data-git-linebar
>
  {@render children()}
</div>
