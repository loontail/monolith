<script lang="ts">
  // A card as CardList draws one under its head: the ground most rows stand on, a line between two
  // rows and none over what belongs to the row above (`data-attached`). `width` in px; null: as wide
  // as what holds it.
  import type { Snippet } from 'svelte';

  let { width = 380, children }: { width?: number | null; children: Snippet } = $props();
</script>

<div
  data-card
  class="overflow-hidden rounded-md border border-line surface-card [&>*+*]:border-t [&>*+[data-attached]]:border-t-0"
  style:width={width === null ? undefined : `${width}px`}
>
  {@render children()}
</div>
