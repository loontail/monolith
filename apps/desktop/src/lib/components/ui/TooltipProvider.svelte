<script lang="ts">
  // Tooltips for everything inside: the page's one tooltip (`TipLayer`) and, until the last of the
  // old tooltips is gone (DS-4), what those need.
  import { Tooltip } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import TipLayer from './TipLayer.svelte';

  let { children }: { children: Snippet } = $props();
</script>

<Tooltip.Provider delayDuration={300}>
  {@render children()}
</Tooltip.Provider>
<TipLayer />
