<script lang="ts">
  // A language server's hover text (W4-10), drawn by the chat's safe Markdown renderer (brief
  // §9.2): elements and text only, no HTML string, nothing remote; raw HTML in the server's
  // Markdown shows as text, and links open through the confirm dialog.
  import Markdown from '$lib/components/markdown/Markdown.svelte';

  let { markdown }: { markdown: string } = $props();
</script>

<div class="max-h-[320px] max-w-[560px] overflow-auto px-2.5 py-1.5 text-[12.5px]" data-lsp-hover>
  <Markdown text={markdown} compact />
</div>
