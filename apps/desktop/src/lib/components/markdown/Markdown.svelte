<script lang="ts">
  // Markdown as elements and text only ($lib/markdown): no {@html}, nothing remote.
  import { parseMarkdown } from '$lib/markdown';
  import Blocks from './Blocks.svelte';

  let { text, class: className }: { text: string; class?: string } = $props();
  let nodes = $derived(parseMarkdown(text));
</script>

<div class={['markdown select-text', className]}>
  <Blocks blocks={nodes} />
</div>

<style>
  .markdown {
    font-size: 13.5px;
    line-height: 1.6;
    color: var(--body);
    overflow-wrap: anywhere;
  }
</style>
