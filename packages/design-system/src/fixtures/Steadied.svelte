<script lang="ts">
  // What a `Steady` shows of a `Held` or a `Latest` (steady.dom.test.ts), giving way itself or leaving
  // that to the view (`hides`), which then reads `late`.
  import Steady from '../Steady.svelte';
  import type { SteadyOf } from '../hold.svelte';

  let {
    of,
    scale = 'page',
    hides = true,
  }: { of: SteadyOf<string>; scale?: 'page' | 'row'; hides?: boolean } = $props();
  let late = $state(false);
</script>

<Steady {of} {scale} {hides} bind:late data-steadied data-late={late || undefined}>
  {#snippet children(text)}<p data-shown>{text}</p>{/snippet}
</Steady>
