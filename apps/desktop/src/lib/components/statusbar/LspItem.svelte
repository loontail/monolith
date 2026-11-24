<script lang="ts">
  // The status bar's language-server item (W4-10): the active file's server, its state and the
  // project's problem counts. Nothing shows for other tabs or files without a server.
  import { activeEditor } from '$lib/workspace/editor/active.svelte';
  import LspStatus from '../workspace/lsp/LspStatus.svelte';
</script>

{#if activeEditor.current}
  <LspStatus doc={activeEditor.current.doc} />
{/if}
