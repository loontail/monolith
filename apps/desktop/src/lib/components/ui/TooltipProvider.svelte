<script lang="ts">
  // Tooltips for everything inside: the page's one tooltip (`TipLayer`).
  import type { Snippet } from 'svelte';
  import TipLayer from './TipLayer.svelte';

  let { children }: { children: Snippet } = $props();
</script>

{@render children()}
<TipLayer />
