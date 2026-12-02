<script lang="ts">
  // Rows of cut texts (cut.dom.test.ts): one text, or a long list; what the first says of its cut.
  import CutText from '../CutText.svelte';

  let {
    texts,
    at = 'end',
    tip = false,
    pre = false,
  }: { texts: readonly string[]; at?: 'end' | 'start'; tip?: boolean; pre?: boolean } = $props();
  let cut = $state(false);
</script>

<div data-first-cut={cut}>
  {#each texts as text, i (i)}
    <div class="flex" data-row={i}>
      {#if i === 0}<CutText {text} {at} {tip} {pre} bind:cut data-cut-row={i} />{:else}<CutText
          {text}
          {at}
          {tip}
          {pre}
          data-cut-row={i}
        />{/if}
    </div>
  {/each}
</div>
