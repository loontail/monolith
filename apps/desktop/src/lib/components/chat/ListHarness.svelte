<script lang="ts">
  // Tests only: a windowed list of `count` plain rows, each `high` px as its estimate says.
  import type { Anchor } from '$lib/chat/virtual';
  import VirtualList from './VirtualList.svelte';

  let { count, high = 50, start = null }: { count: number; high?: number; start?: Anchor | null } = $props();
  let rows = $derived(Array.from({ length: count }, (_, i) => ({ key: `r${i}` })));
</script>

<VirtualList {rows} estimate={() => high} {start}>
  {#snippet row(r: { key: string })}<p>{r.key}</p>{/snippet}
</VirtualList>
