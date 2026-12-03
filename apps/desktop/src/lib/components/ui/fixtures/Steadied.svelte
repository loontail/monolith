<script lang="ts">
  // What a `Steady` shows of a `Held` or a `Latest` (steady.dom.test.ts).
  import Steady from '../Steady.svelte';
  import type { SteadyOf } from '../hold.svelte';

  let { of }: { of: SteadyOf<string> } = $props();
</script>

<Steady {of} data-steadied>
  {#snippet children(text)}<p data-shown>{text}</p>{/snippet}
</Steady>
