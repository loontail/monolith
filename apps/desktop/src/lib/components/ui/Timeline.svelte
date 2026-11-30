<script lang="ts">
  // Where a video or a sound is: what has played (`fg`), what is read already (`lineStrong`) and
  // the rest, a knob at the place, and under the pointer the time a click goes to. A click or a drag
  // goes there; the arrows step 5 s, Page Up and Down a tenth, Home and End to the ends.
  import { cn } from '$lib/utils';
  import type { TimelineProps } from './types';

  let {
    value,
    max,
    buffered = [],
    label,
    format,
    onseek,
    disabled = false,
    class: className,
    ...rest
  }: TimelineProps = $props();

  /** Seconds an arrow moves. */
  const STEP = 5;

  let el = $state<HTMLElement | null>(null);
  let hover = $state<{ x: number; at: number } | null>(null);
  let dragging = $state(false);

  let off = $derived(disabled || !(max > 0));
  const part = (t: number) => (max > 0 ? Math.min(1, Math.max(0, t / max)) : 0);
  let played = $derived(part(value));

  /** The time under the pointer, and how far from the left that is. */
  function at(e: PointerEvent): { x: number; at: number } {
    const box = el?.getBoundingClientRect();
    const width = box && box.width > 0 ? box.width : 1;
    const x = Math.min(width, Math.max(0, e.clientX - (box?.left ?? 0)));
    return { x, at: (x / width) * max };
  }

  function go(t: number): void {
    if (!off) onseek(Math.min(max, Math.max(0, t)));
  }

  function onpointerdown(e: PointerEvent & { currentTarget: HTMLElement }): void {
    if (off || e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragging = true;
    go(at(e).at);
  }

  function onpointermove(e: PointerEvent): void {
    if (off) return;
    hover = at(e);
    if (dragging) go(hover.at);
  }

  function onkeydown(e: KeyboardEvent): void {
    if (off) return;
    const steps: Record<string, number> = {
      ArrowLeft: value - STEP,
      ArrowDown: value - STEP,
      ArrowRight: value + STEP,
      ArrowUp: value + STEP,
      PageDown: value - max / 10,
      PageUp: value + max / 10,
      Home: 0,
      End: max,
    };
    const to = steps[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    go(to);
  }
</script>

<div
  bind:this={el}
  {...rest}
  role="slider"
  tabindex={off ? -1 : 0}
  aria-label={label}
  aria-valuemin={0}
  aria-valuemax={Math.max(0, Math.round(max))}
  aria-valuenow={Math.round(Math.min(Math.max(0, value), Math.max(0, max)))}
  aria-valuetext={max > 0 ? `${format(value)} / ${format(max)}` : format(value)}
  aria-disabled={off || undefined}
  class={cn(
    'relative flex h-5 min-w-0 touch-none items-center rounded-xs select-none',
    !off && 'cursor-pointer',
    className,
  )}
  {onpointerdown}
  {onpointermove}
  onpointerup={() => (dragging = false)}
  onpointercancel={() => (dragging = false)}
  onpointerleave={() => {
    if (!dragging) hover = null;
  }}
  {onkeydown}
  data-timeline
>
  <div class="relative h-1 w-full rounded-full bg-selected forced-colors:bg-[GrayText]">
    {#each buffered as [from, to], i (i)}
      <div
        class="absolute inset-y-0 rounded-full bg-line-strong"
        style:left="{part(from) * 100}%"
        style:width="{Math.max(0, part(to) - part(from)) * 100}%"
        data-timeline-buffered
      ></div>
    {/each}
    <div
      class={cn(
        'absolute inset-y-0 left-0 rounded-full forced-colors:bg-[Highlight]',
        off ? 'bg-disabled' : 'bg-fg',
      )}
      style:width="{played * 100}%"
      data-timeline-played
    ></div>
    <div
      class={cn(
        'absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full forced-colors:bg-[CanvasText]',
        off ? 'bg-disabled' : 'bg-fg',
      )}
      style:left="{played * 100}%"
    ></div>
  </div>
  {#if hover && !off}
    <div
      class="pointer-events-none absolute bottom-full z-tip mb-1.5 -translate-x-1/2 rounded-xs border border-line-strong surface-card px-1.5 py-px text-caption whitespace-nowrap text-fg tabular-nums"
      style:left="{hover.x}px"
      data-timeline-hover
    >
      {format(hover.at)}
    </div>
  {/if}
</div>
