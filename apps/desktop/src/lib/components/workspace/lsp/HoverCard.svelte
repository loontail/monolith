<script lang="ts">
  // A language server's hover text, drawn by the chat's safe Markdown renderer:
  // elements and text only, no HTML string, nothing remote; raw HTML in the server's
  // Markdown shows as text, and links open through the confirm dialog.
  import Markdown from '$lib/components/markdown/Markdown.svelte';

  let { markdown }: { markdown: string } = $props();
</script>

<div class="max-h-details max-w-hover-card overflow-auto px-2.5 py-1.5 text-label" data-lsp-hover>
  <Markdown text={markdown} />
</div>
