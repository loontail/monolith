<script lang="ts">
  // Text from a request with its hidden characters shown as marked tokens (⟨U+202E⟩, BT-06).
  // Inline and without whitespace of its own, so it fits inside <pre> and code.
  import { visibleParts } from '$lib/cards/visibleText';

  let { text }: { text: string } = $props();
  let parts = $derived(visibleParts(text));
</script>

{#each parts as part, i (i)}{#if part.hidden}<span
      class="mx-px rounded-[3px] bg-state-attention/15 px-0.5 font-mono text-[0.92em] text-state-attention"
      data-hidden-char
    >
      {part.text}
    </span>{:else}{part.text}{/if}{/each}
