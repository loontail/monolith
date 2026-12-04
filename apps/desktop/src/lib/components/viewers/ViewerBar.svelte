<script lang="ts">
  // A viewer's one floating bar: bottom centre, 16 px over the bottom of the
  // viewer, 40 high, radius 13, `card` with a `lineStrong` border and the popover shadow, padding
  // 0 6, small icon buttons and short values. It never fades (nothing hides itself), but over a
  // video in full screen, while it plays and the pointer rests (`away`). It lies over the viewer
  // frames (z-bar over their host). Its parent is `relative`; scrolling viewers end with 72 px of
  // room so it covers nothing. Left and Right move between its buttons.
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';

  let {
    label,
    width,
    away = false,
    children,
  }: {
    label: string;
    /** Px, at most: a bar with a line that takes the room left (the player's). */
    width?: number;
    away?: boolean;
    children: Snippet;
  } = $props();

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
  class={cn(
    'pointer-events-none absolute inset-x-0 bottom-4 z-bar flex justify-center px-4 transition-opacity',
    away && 'opacity-0',
  )}
  data-viewer-bar-place
>
  <div
    bind:this={bar}
    role="toolbar"
    tabindex="-1"
    aria-label={label}
    class={cn(
      // Over the view as a popover: its controls of 26 stand 7 px into its 13 and are 6 round.
      'flex h-10 max-w-full min-w-0 items-center gap-0.5 rounded-pop border border-line-strong surface-card px-1.5 shadow-float frost-plate glass:px-[7px]',
      // A bar of a set width is made to fit it: its line's time shows over it.
      width === undefined && 'overflow-x-auto',
      !away && 'pointer-events-auto',
    )}
    style:width={width === undefined ? undefined : `${width}px`}
    data-viewer-bar
    data-away={away || undefined}
    {onkeydown}
  >
    {@render children()}
  </div>
</div>
