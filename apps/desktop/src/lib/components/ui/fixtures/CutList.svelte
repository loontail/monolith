<script lang="ts">
  // Rows of cut texts (cut.dom.test.ts): one text, or a long list; what the first says of its cut.
  import CutText from '../CutText.svelte';

  let {
    texts,
    at = 'end',
    tip = false,
  }: { texts: readonly string[]; at?: 'end' | 'start'; tip?: boolean } = $props();
  let cut = $state(false);
</script>

<div data-first-cut={cut}>
  {#each texts as text, i (i)}
    <div class="flex" data-row={i}>
      {#if i === 0}<CutText {text} {at} {tip} bind:cut data-cut-row={i} />{:else}<CutText
          {text}
          {at}
          {tip}
          data-cut-row={i}
        />{/if}
    </div>
  {/each}
</div>
