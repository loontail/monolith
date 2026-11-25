<script lang="ts">
  // DEV ONLY: a name and what it names.
  import type { Snippet } from 'svelte';

  let { name, children }: { name: string; children: Snippet } = $props();
</script>

<div class="grid min-w-0 grid-cols-[104px_minmax(0,1fr)] items-center gap-3">
  <span class="text-caption text-muted">{name}</span>
  <div class="flex min-w-0 flex-wrap items-center gap-2">{@render children()}</div>
</div>
