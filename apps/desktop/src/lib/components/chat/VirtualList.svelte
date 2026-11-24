<script lang="ts" generics="T extends { key: string }">
  // A windowed list for long chats (docs/design/chat-structured.md 5): only the rows near
  // the viewport are in the page. Rows are measured as they render (ResizeObserver);
  // rows above the viewport that change height move the scroll position by the same amount,
  // so what the user reads stays put. While the view is at the bottom, new content keeps
  // it there; scrolling up (wheel, keys, the scrollbar) lets go until the bottom is reached
  // again.
  import { onDestroy, type Snippet } from 'svelte';
  import { anchorShift, atBottom, rowTops, visibleRange } from '$lib/chat/virtual';
  import { cn } from '$lib/utils';

  let {
    rows,
    estimate,
    row,
    overscan = 1000,
    label,
    class: className,
    innerClass,
    rowClass,
    onBottomChange,
  }: {
    rows: readonly T[];
    estimate: (row: T) => number;
    row: Snippet<[T]>;
    overscan?: number;
    label?: string;
    class?: string;
    innerClass?: string;
    /** Classes of each row's box (e.g. the column's side padding). */
    rowClass?: string;
    onBottomChange?: (atBottom: boolean) => void;
  } = $props();

  let scroller: HTMLDivElement | undefined = $state();
  let scrollTop = $state(0);
  let viewport = $state(800);
  // Measured heights by row key; `version` makes the layout follow them (one bump per
  // batch of measurements, not one per row).
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const heights = new Map<string, number>();
  let version = $state(0);
  /** New content keeps the bottom in view. */
  let stick = true;
  let lastTop = 0;
  let programmatic = false;
  let bottom = true;

  let index = $derived(new Map(rows.map((r, i) => [r.key, i])));
  let tops = $derived.by(() => {
    void version;
    return rowTops(rows.map((r) => heights.get(r.key) ?? estimate(r)));
  });
  let total = $derived(tops[tops.length - 1] ?? 0);
  let range = $derived(visibleRange(tops, scrollTop - overscan, scrollTop + viewport + overscan));
  let shown = $derived(rows.slice(range[0], range[1]).map((r, j) => ({ r, i: range[0] + j })));

  function setTop(value: number): void {
    if (!scroller) return;
    programmatic = true;
    scroller.scrollTop = value;
    scrollTop = scroller.scrollTop;
    lastTop = scrollTop;
  }

  function report(): void {
    if (!scroller) return;
    const now = atBottom(scroller.scrollTop, scroller.clientHeight, scroller.scrollHeight);
    if (now !== bottom) {
      bottom = now;
      onBottomChange?.(now);
    }
  }

  const observer =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => {
          const changes: { top: number; before: number; after: number }[] = [];
          for (const entry of entries) {
            const el = entry.target as HTMLElement;
            if (el === scroller) {
              viewport = el.clientHeight;
              // A shorter view at the bottom (the composer grew, e.g. the `/` menu opened)
              // keeps showing the latest rows (ux-audit P2-10).
              if (stick) setTop(el.scrollHeight);
              continue;
            }
            const key = el.dataset.key;
            if (!key) continue;
            const i = index.get(key);
            if (i === undefined) continue;
            const after = entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight;
            const before = heights.get(key) ?? estimate(rows[i] as T);
            if (Math.abs(after - before) < 0.5) {
              heights.set(key, after);
              continue;
            }
            heights.set(key, after);
            changes.push({ top: tops[i] ?? 0, before, after });
          }
          if (changes.length === 0) return;
          version++;
          if (!stick && scroller) {
            const shift = anchorShift(changes, scroller.scrollTop);
            if (shift !== 0) setTop(scroller.scrollTop + shift);
          }
        })
      : null;

  onDestroy(() => observer?.disconnect());

  $effect(() => {
    if (!scroller || !observer) return;
    observer.observe(scroller);
    viewport = scroller.clientHeight;
    return () => {
      if (scroller) observer.unobserve(scroller);
    };
  });

  // New rows or taller content while at the bottom: stay at the bottom (before paint).
  $effect(() => {
    void total;
    if (stick && scroller) setTop(scroller.scrollHeight);
    report();
  });

  function measure(node: HTMLElement) {
    observer?.observe(node);
    return {
      destroy: () => observer?.unobserve(node),
    };
  }

  let frame = 0;
  function onscroll(): void {
    if (!scroller) return;
    const top = scroller.scrollTop;
    if (programmatic) {
      programmatic = false;
    } else {
      if (top < lastTop - 1) stick = false;
      if (atBottom(top, scroller.clientHeight, scroller.scrollHeight)) stick = true;
    }
    lastTop = top;
    report();
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (scroller) scrollTop = scroller.scrollTop;
    });
  }

  function onwheel(event: WheelEvent): void {
    if (event.deltaY < 0) stick = false;
  }

  function onkeydown(event: KeyboardEvent): void {
    if (['PageUp', 'ArrowUp', 'Home'].includes(event.key)) stick = false;
  }

  /** Brings a row into view (the Inbox opened a card); the bottom is let go. */
  export function scrollToKey(key: string): boolean {
    const i = index.get(key);
    if (i === undefined || !scroller) return false;
    stick = false;
    setTop(Math.max(0, (tops[i] ?? 0) - 96));
    return true;
  }

  /** "Jump to latest". */
  export function scrollToBottom(): void {
    stick = true;
    if (scroller) setTop(scroller.scrollHeight);
    report();
  }
</script>

<!-- A scroll container: wheel and keys only tell it that the user scrolls up. It takes focus
     (Tab), so PageUp/PageDown and the arrows scroll it from the keyboard (CU-22). -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<div
  bind:this={scroller}
  class={cn(
    // The app's focus outline, drawn inside the scroller (outside it would be clipped).
    'min-h-0 overflow-y-auto [overflow-anchor:none] focus-visible:[outline-offset:-2px]',
    className,
  )}
  role="log"
  aria-label={label}
  aria-live="off"
  tabindex="0"
  {onscroll}
  {onwheel}
  {onkeydown}
>
  <div class={cn('relative', innerClass)} style:height="{total}px">
    {#each shown as s (s.r.key)}
      <div
        class={cn('absolute inset-x-0', rowClass)}
        style:top="{tops[s.i]}px"
        data-key={s.r.key}
        use:measure
      >
        {@render row(s.r)}
      </div>
    {/each}
  </div>
</div>
