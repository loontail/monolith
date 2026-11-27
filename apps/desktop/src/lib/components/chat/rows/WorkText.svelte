<script lang="ts">
  // A text between the steps of opened work.
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import type { TextItem } from '$lib/chat/timeline.svelte';
  import StepFrame from './StepFrame.svelte';

  let { item, first, last }: { item: TextItem; first: boolean; last: boolean } = $props();
</script>

<StepFrame {first} {last}>
  <div class="px-[13px] py-[9px]"><Markdown blocks={item.blocks} /></div>
</StepFrame>
