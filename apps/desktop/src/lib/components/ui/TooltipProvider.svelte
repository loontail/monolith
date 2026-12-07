<script lang="ts">
  // Tooltips for everything inside: the page's one tooltip (`TipLayer`), and the first drawing of
  // what floats, done once while the page is idle (`OverlayWarmth`).
  import type { Snippet } from 'svelte';
  import OverlayWarmth from './OverlayWarmth.svelte';
  import TipLayer from './TipLayer.svelte';

  let { children }: { children: Snippet } = $props();
</script>

{@render children()}
<TipLayer />
<OverlayWarmth />
