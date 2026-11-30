<script lang="ts">
  // A text of the model's between the steps of opened work: a step of its own on their line, its
  // sign beside its first line and its words where the steps' words stand. The line runs from the
  // first row of the work to its last, as it does for the steps (StepRow).
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { MessageSquareText } from '$lib/components/ui/icons';
  import type { TextItem } from '$lib/chat/timeline.svelte';

  let { item, first, last }: { item: TextItem; first: boolean; last: boolean } = $props();

  // The sign stands in the middle of the first line (4 px above the text, a 20 px line), 3 px off
  // the line above and below it, as a step's does.
  const SIGN = 16;
  const MIDDLE = 14;
</script>

<div class="relative flex gap-2.5" data-work-text>
  {#if !first}
    <span
      class="pointer-events-none absolute top-0 left-[7.5px] w-px bg-line-strong"
      style:height="{MIDDLE - SIGN / 2 - 3}px"
      aria-hidden="true"
      data-rail="above"
    ></span>
  {/if}
  {#if !last}
    <span
      class="pointer-events-none absolute bottom-0 left-[7.5px] w-px bg-line-strong"
      style:top="{MIDDLE + SIGN / 2 + 3}px"
      aria-hidden="true"
      data-rail="below"
    ></span>
  {/if}
  <span class="grid h-7 w-4 shrink-0 place-items-center text-faint" aria-hidden="true" data-step-sign>
    <MessageSquareText size={16} />
  </span>
  <div class="min-w-0 flex-1 py-1"><Markdown blocks={item.blocks} class="md-muted" /></div>
</div>
