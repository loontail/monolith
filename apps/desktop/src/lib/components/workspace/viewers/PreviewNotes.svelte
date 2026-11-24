<script lang="ts">
  // What a preview left out, one after another in a footer (W5-05).
  import type { PreviewNote } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { noteKey } from '$lib/workspace/previewData';

  let { notes }: { notes: readonly PreviewNote[] } = $props();
  const t = i18n.t;
  /** Facts, not warnings. */
  const QUIET = new Set(['cachedValues', 'firstFaceOnly', 'deletedText', 'commentsNotShown']);
</script>

{#each notes as note (note.code)}
  {@const words = t(noteKey(note), { count: note.count })}
  <span aria-hidden="true">·</span>
  <span
    class={['truncate', !QUIET.has(note.code) && 'text-state-attention']}
    title={words}
    data-preview-note={note.code}
  >
    {words}
  </span>
{/each}
