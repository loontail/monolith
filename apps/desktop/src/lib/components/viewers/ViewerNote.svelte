<script lang="ts">
  // What a viewer left out or turned off: one line at its bottom, as high as a text's status line
  // (35 px with its rule, so Preview and Edit end on one line), 12.5 px in `textMuted`, with its one
  // action when there is one. Several notes share the line,
  // a dot between them; a line that is cut ends with its ellipsis against its words and shows all of
  // it on hover. A viewer with a status line (the 3D model's) puts its facts here as notes and its
  // switches at the end; the notes give way first.
  import type { Snippet } from 'svelte';
  import { Button, CutParts, type CutPart } from '@monolith/design-system';

  let {
    notes,
    action = null,
    end,
    label,
  }: {
    notes: readonly { id: string; text: string }[];
    action?: { label: string; onclick: () => void } | null;
    /** At the right end: the switches of a status line. */
    end?: Snippet;
    /** The name of a status line. */
    label?: string;
  } = $props();

  /** Between two notes: a dot with half an em on each side. */
  const BETWEEN = ' · ';
  let parts = $derived(
    notes.flatMap((note, i): CutPart[] =>
      i > 0 ? [{ text: BETWEEN }, { text: note.text }] : [{ text: note.text }],
    ),
  );
</script>

{#if notes.length > 0 || end}
  <div
    class="flex h-[calc(var(--space-chip)+--spacing(3)+1px)] shrink-0 items-center gap-2 border-t border-line px-4 text-label text-muted"
    class:pr-2.5={end !== undefined}
    role={end ? 'group' : 'status'}
    aria-label={label}
    data-viewer-note
  >
    <span class="flex min-w-0 flex-1" role={end ? 'status' : undefined}>
      <CutParts
        {parts}
        tip
        class="flex-1"
        data-preview-note={notes.length > 0 ? notes.map((note) => note.id).join(' ') : undefined}
      />
    </span>
    {#if action}
      <Button size="sm" variant="ghost" onclick={action.onclick}>{action.label}</Button>
    {/if}
    {#if end}
      <div class="flex shrink-0 items-center gap-0.5" data-viewer-note-end>{@render end()}</div>
    {/if}
  </div>
{/if}
