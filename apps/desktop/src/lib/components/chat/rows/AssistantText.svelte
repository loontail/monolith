<script lang="ts">
  // Claude's text: full-width markdown with a soft caret while the block streams. The item
  // parses its own blocks (complete ones once), so a frame only touches the growing tail.
  // A typed `/context` or `/usage` answer shows its structured copy as tables (W3-05).
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import UsageAnswer from '$lib/components/usage/UsageAnswer.svelte';
  import type { TextItem } from '$lib/chat/timeline.svelte';

  let { item, muted = false }: { item: TextItem; muted?: boolean } = $props();
</script>

{#if item.report}
  <UsageAnswer report={item.report} />
{:else}
  <Markdown
    blocks={item.blocks}
    streaming={item.streaming}
    compact={muted}
    class={muted ? 'text-muted-foreground' : undefined}
  />
{/if}
