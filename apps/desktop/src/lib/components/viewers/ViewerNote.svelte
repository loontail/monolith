<script lang="ts">
  // What a viewer left out or turned off: one line at its bottom, 32 px,
  // 12.5 px in `textMuted`, with its one action when there is one. Several notes share the line; a
  // line that is cut shows all of it on hover. A viewer with a status line (the 3D model's) puts its
  // facts here as notes and its switches at the end; the notes give way first.
  import type { Snippet } from 'svelte';
  import { Button, fullText } from '$lib/components/ui';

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

  let whole = $derived(notes.map((note) => note.text).join(' · '));
</script>

{#if notes.length > 0 || end}
  <div
    class="flex h-8 shrink-0 items-center gap-2 border-t border-line px-4 text-label text-muted"
    class:pr-2.5={end !== undefined}
    role={end ? 'group' : 'status'}
    aria-label={label}
    data-viewer-note
  >
    <span class="min-w-0 flex-1 truncate" role={end ? 'status' : undefined} use:fullText={whole}>
      <!-- By place: the notes come from the core and the viewer, and nothing makes them unique. -->
      {#each notes as note, i (i)}{#if i > 0}<span class="mx-1.5" aria-hidden="true">·</span>{/if}<span
          data-preview-note={note.id}
        >
          {note.text}
        </span>{/each}
    </span>
    {#if action}
      <Button size="sm" variant="ghost" onclick={action.onclick}>{action.label}</Button>
    {/if}
    {#if end}
      <div class="flex shrink-0 items-center gap-0.5" data-viewer-note-end>{@render end()}</div>
    {/if}
  </div>
{/if}
