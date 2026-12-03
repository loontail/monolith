<script lang="ts">
  // An island that may be split, with a side its view shows or not, and a second side that finds the
  // room taken; or an island that is not split.
  import Island from '../Island.svelte';
  import IslandSide from '../IslandSide.svelte';

  let {
    split = true,
    side = $bindable(true),
    second = false,
    at = 'start',
  }: { split?: boolean; side?: boolean; second?: boolean; at?: 'start' | 'end' } = $props();

  const edge = { label: 'Contents width', min: 160, most: 520, default: 220 };
</script>

<Island main {split} data-test-island>
  {#if side}
    <IslandSide {at} rest={320} width={(max) => Math.min(220, max)} {edge} data-test-side>
      <p>side</p>
    </IslandSide>
  {/if}
  {#if second}
    <IslandSide rest={320} width={() => 200} {edge} data-test-second>
      <p>second</p>
    </IslandSide>
  {/if}
  <p data-test-view>view</p>
</Island>
