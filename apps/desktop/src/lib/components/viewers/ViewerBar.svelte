<script lang="ts">
  // A viewer's one floating bar (files-editor.md 2.11): bottom centre, 16 px over the bottom of the
  // viewer, 40 high, radius 12, `card` with a `lineStrong` border and the popover shadow, padding
  // 0 6, small icon buttons and short values. It never fades (nothing hides itself), and lies over
  // the viewer frames (z-bar over their host). Its parent is `relative`; scrolling viewers end with
  // 72 px of room so it covers nothing. Left and Right move between its buttons.
  import type { Snippet } from 'svelte';

  let { label, children }: { label: string; children: Snippet } = $props();

  let bar = $state<HTMLElement | null>(null);

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    // A field keeps its own keys.
    if (event.target instanceof HTMLInputElement) return;
    const buttons = [...(bar?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const next = buttons[(at + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length];
    next?.focus();
  }
</script>

<div
  class="pointer-events-none absolute inset-x-0 bottom-4 z-bar flex justify-center px-4"
  data-viewer-bar-place
>
  <div
    bind:this={bar}
    role="toolbar"
    tabindex="-1"
    aria-label={label}
    class="pointer-events-auto flex h-10 max-w-full min-w-0 items-center gap-0.5 overflow-x-auto rounded-lg border border-line-strong surface-card px-1.5 shadow-pop"
    data-viewer-bar
    {onkeydown}
  >
    {@render children()}
  </div>
</div>
