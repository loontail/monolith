<script lang="ts">
  // A card of rows that fills (CardList `fill`) over a scroller of its own, its rows in a box of their
  // own as a long list draws those that are seen: `shift` draws the next ones, `more` puts a line
  // under the scroller (cardList.dom.test.ts).
  import CardList from '../CardList.svelte';

  let from = $state(0);
  let more = $state(false);
  const rows = $derived(Array.from({ length: 10 }, (_, i) => `row ${from + i}`));
</script>

<button type="button" data-testid="shift" onclick={() => (from += 1)}>shift</button>
<button type="button" data-testid="more" onclick={() => (more = true)}>more</button>
<CardList label="Files" fill={120} section={false} data-testid="list">
  <div class="min-h-0 overflow-y-auto" data-fill data-testid="scroller">
    <div data-testid="rows">
      {#each rows as row (row)}<div>{row}</div>{/each}
    </div>
  </div>
  {#if more}<div data-testid="line">and 2,990 more</div>{/if}
</CardList>
