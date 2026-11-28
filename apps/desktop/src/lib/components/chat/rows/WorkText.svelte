<script lang="ts">
  // A text between the steps of opened work, where their words stand: the line of the steps runs
  // past it, unless it comes before the first step or after the last.
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import type { TextItem } from '$lib/chat/timeline.svelte';

  let { item, first, last }: { item: TextItem; first: boolean; last: boolean } = $props();
</script>

<div class="relative py-1 pl-[26px]" data-work-text>
  {#if !first && !last}
    <span
      class="pointer-events-none absolute inset-y-0 left-[7.5px] w-px bg-line-strong"
      aria-hidden="true"
      data-rail="past"
    ></span>
  {/if}
  <Markdown blocks={item.blocks} class="md-muted" />
</div>
