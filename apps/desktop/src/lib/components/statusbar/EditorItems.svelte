<script lang="ts">
  // The status bar's editor items (W3-11 hosting W3-14's footer): while a file tab is active,
  // its line and column, selection, wrap and whitespace, indentation, encoding, line breaks
  // and language. Nothing shows for any other tab.
  import { activeEditor } from '$lib/workspace/editor/active.svelte';
  import EditorFooter from '../workspace/EditorFooter.svelte';
</script>

{#if activeEditor.current}
  {@const editor = activeEditor.current}
  <EditorFooter doc={editor.doc} buffer={editor.buffer} onreopen={(encoding) => editor.reopen(encoding)} />
{/if}
