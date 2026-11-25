<script lang="ts">
  // A short value in a viewer's bar: "100%", "3 / 12".
  import type { Snippet } from 'svelte';

  let { children, label }: { children: Snippet; label?: string } = $props();
</script>

<span
  class="min-w-11 shrink-0 px-1 text-center text-label whitespace-nowrap text-muted tabular-nums"
  aria-label={label}
  data-bar-value
>
  {@render children()}
</span>
