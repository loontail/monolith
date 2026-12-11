<script lang="ts">
  // A pane with its head and two lists that scroll under it, and a bar over a view that is always
  // split (paneHead.dom.test.ts).
  import Bar from '../Bar.svelte';
  import { scrollEdge } from '../scrollEdge';

  let second = $state(true);
</script>

<section data-pane data-testid="pane">
  <Bar inset="panel" title="Changes" data-testid="head" />
  <div data-testid="first" {@attach scrollEdge}></div>
  {#if second}
    <div data-testid="second" {@attach scrollEdge}></div>
  {/if}
  <button type="button" data-testid="drop" onclick={() => (second = false)}>Drop</button>
</section>
<div data-testid="outside" {@attach scrollEdge}></div>
<Bar inset="file" line data-testid="always" />
<section data-pane data-testid="over-pane">
  <Bar inset="panel" title="Chat" over data-testid="over" />
  <div data-testid="under" {@attach scrollEdge}></div>
</section>
