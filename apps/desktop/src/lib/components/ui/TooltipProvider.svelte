<script lang="ts">
  // Tooltips for everything inside: the page's one tooltip (`TipLayer`, design-system.md 2.10 `Tip`).
  import type { Snippet } from 'svelte';
  import TipLayer from './TipLayer.svelte';

  let { children }: { children: Snippet } = $props();
</script>

{@render children()}
<TipLayer />
