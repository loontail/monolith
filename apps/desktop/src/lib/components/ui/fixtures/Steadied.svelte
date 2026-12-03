<script lang="ts">
  // What a `Steady` shows of a `Held` or a `Latest` (steady.dom.test.ts), with its own late line or
  // none (`late`).
  import Steady from '../Steady.svelte';
  import type { SteadyOf } from '../hold.svelte';

  let { of, late = true }: { of: SteadyOf<string>; late?: boolean } = $props();
</script>

<Steady {of} {late} data-steadied>
  {#snippet children(text)}<p data-shown>{text}</p>{/snippet}
</Steady>
