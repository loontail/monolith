<script lang="ts">
  // Markdown as elements and text only ($lib/markdown): no {@html}, nothing remote. Takes
  // the text, or blocks parsed elsewhere (a chat item parses its own, once per block).
  import { parseMarkdown, type Block } from '$lib/markdown';
  import Blocks from './Blocks.svelte';

  let {
    text = '',
    blocks,
    compact = false,
    streaming = false,
    class: className,
  }: {
    text?: string;
    blocks?: Block[];
    compact?: boolean;
    streaming?: boolean;
    class?: string;
  } = $props();
  let nodes = $derived(blocks ?? parseMarkdown(text));
</script>

<div class={['md select-text', compact && 'md-compact', className]}>
  {#if streaming && nodes.length === 0}
    <p><span class="md-caret" aria-hidden="true"></span></p>
  {:else}
    <Blocks blocks={nodes} caret={streaming} />
  {/if}
</div>
