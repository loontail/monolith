<script lang="ts">
  // The rows of a story, one under another (`Row`), with a title over them when it has one.
  import type { Snippet } from 'svelte';

  let { title, children }: { title?: string; children: Snippet } = $props();
</script>

<section class="grid min-w-0 content-start gap-4">
  {#if title}<h2 class="border-b border-line pb-1.5 text-title">{title}</h2>{/if}
  {@render children()}
</section>
