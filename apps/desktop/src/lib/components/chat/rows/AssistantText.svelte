<script lang="ts">
  // Claude's text: full-width markdown with a soft caret while the block streams. The item
  // parses its own blocks (complete ones once), so a frame only touches the growing tail.
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import type { TextItem } from '$lib/chat/timeline.svelte';

  let { item, muted = false }: { item: TextItem; muted?: boolean } = $props();
</script>

<Markdown
  blocks={item.blocks}
  streaming={item.streaming}
  compact={muted}
  class={muted ? 'text-muted-foreground' : undefined}
/>
