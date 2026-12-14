<script lang="ts">
  // A story's row: what it shows, named on its left (a kind, a size, a state), as the app's gallery
  // lays them out.
  import type { Snippet } from 'svelte';

  let { name, children }: { name: string; children: Snippet } = $props();
</script>

<div class="grid min-w-0 grid-cols-[120px_minmax(0,1fr)] items-center gap-3" data-story-row={name}>
  <span class="text-caption text-muted">{name}</span>
  <div class="flex min-w-0 flex-wrap items-center gap-2">{@render children()}</div>
</div>
