<script lang="ts" generics="T extends { key: string }">
  // A windowed list for long chats: only the rows near the
  // viewport are in the page, from the first draw on: the rows where the view starts (its end, or
  // the row it was left at). Rows are measured as they render (ResizeObserver). Whatever changes,
  // rows that fold or open, rows that come, measured heights: what is read keeps its place. While
  // the view is at the end, new content keeps it there; scrolling up (wheel, keys, the scrollbar)
  // lets go until the end is reached again. With `edge`, while it is scrolled the head of its pane
  // closes it with a line (`scrollEdge`): a list under a head is cut by an edge that shows. Scrolling
  // draws other rows only once those in the page come within half the overscan of an edge of the
  // view (`covers`): in between, a frame of scrolling asks nothing of the list.
  import { onDestroy, untrack, type Snippet } from 'svelte';
  import {
    anchorsAt,
    anchorTop,
    atBottom,
    covers,
    rowTops,
    visibleRange,
    type Anchor,
  } from '$lib/chat/virtual';
  import { scrollEdge } from '$lib/components/ui';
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
    start = null,
    edge = false,
    onBottomChange,
    onleave,
    onkeydown,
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
    /** Where the view starts; null: at the end. */
    start?: Anchor | null;
    /** While scrolled, the head of its pane closes it with a line (`scrollEdge`). */
    edge?: boolean;
    onBottomChange?: (atBottom: boolean) => void;
    /** The list goes: where the view was (null: at the end). */
    onleave?: (anchor: Anchor | null) => void;
    onkeydown?: (event: KeyboardEvent) => void;
  } = $props();

  let scroller: HTMLDivElement | undefined = $state();
  let viewport = $state(800);
  // Measured heights by row key; `version` makes the layout follow them (one bump per
  // batch of measurements, not one per row).
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const heights = new Map<string, number>();
  let version = $state(0);
  // What a row is assumed to be high until it was shown, once per row.
  const guesses = new WeakMap<T, number>();
  function heightOf(r: T): number {
    const known = heights.get(r.key) ?? guesses.get(r);
    if (known !== undefined) return known;
    const guess = untrack(() => estimate(r));
    guesses.set(r, guess);
    return guess;
  }
  /** New content keeps the end in view. */
  let stick = untrack(() => start === null);
  let lastTop = 0;
  let programmatic = false;
  let bottom = true;

  let index = $derived(new Map(rows.map((r, i) => [r.key, i])));
  let tops = $derived.by(() => {
    void version;
    return rowTops(rows.map(heightOf));
  });
  let total = $derived(tops[tops.length - 1] ?? 0);
  /**
   * Where the view is scrolled, as the rows in the page follow it. Before the list is in the page it
   * is where the view will start, at `start`'s row or at the end, so the first rows drawn are those
   * it shows and none is drawn only to give way.
   */
  let scrollTop = $state(
    untrack(() => (start ? anchorTop([start], index, tops) : null) ?? Math.max(0, total - viewport)),
  );
  /** The rows in the page, [start, end): the same while its ends are, so they are not gone over again. */
  let inPage: readonly [number, number] = [0, 0];
  let range = $derived.by(() => {
    const [start, end] = visibleRange(tops, scrollTop - overscan, scrollTop + viewport + overscan);
    if (start !== inPage[0] || end !== inPage[1]) inPage = [start, end];
    return inPage;
  });
  let shown = $derived(rows.slice(range[0], range[1]));

  // The rows as they stand in the page, and what keeps its place when they change.
  let drawn: { keys: readonly string[]; tops: Float64Array } = { keys: [], tops: rowTops([]) };
  let anchors: readonly Anchor[] = untrack(() => (start ? [start] : []));
  let kept = untrack(() => start !== null);
  /** The layout `anchors` were taken for. */
  let anchoredFor: Float64Array | null = null;

  /** Moves the view. It reads no state: a placement must never follow the user's scrolling. */
  function setTop(value: number): void {
    if (!scroller) return;
    const before = scroller.scrollTop;
    scroller.scrollTop = value;
    const now = scroller.scrollTop;
    // Only a move that happens is told by a scroll event.
    if (now !== before) programmatic = true;
    scrollTop = now;
    lastTop = now;
  }

  function report(): void {
    if (!scroller || scroller.clientHeight === 0) return;
    const now = atBottom(scroller.scrollTop, scroller.clientHeight, scroller.scrollHeight);
    if (now !== bottom) {
      bottom = now;
      onBottomChange?.(now);
    }
  }

  const observer =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => {
          let changed = false;
          for (const entry of entries) {
            const el = entry.target as HTMLElement;
            if (el === scroller) {
              if (el.clientHeight === 0) continue;
              viewport = el.clientHeight;
              // A shorter view at the end (the composer grew) keeps showing the latest rows; a view
              // that is shown again is where it was.
              if (stick || kept) place();
              continue;
            }
            const key = el.dataset.key;
            const i = key === undefined ? undefined : index.get(key);
            if (key === undefined || i === undefined) continue;
            // In a tab that is not shown nothing has a height.
            if (scroller?.clientHeight === 0) continue;
            const after = entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight;
            const before = heightOf(rows[i] as T);
            heights.set(key, after);
            if (Math.abs(after - before) >= 0.5) changed = true;
          }
          if (changed) version++;
        })
      : null;

  onDestroy(() => {
    observer?.disconnect();
    onleave?.(stick ? null : (anchorsAt(drawn.keys, drawn.tops, lastTop)[0] ?? null));
  });

  $effect(() => {
    if (!scroller || !observer) return;
    const el = scroller;
    observer.observe(el);
    if (el.clientHeight > 0) viewport = el.clientHeight;
    return () => observer.unobserve(el);
  });

  // Before the page changes: what is read stands where it stands now.
  $effect.pre(() => {
    const now = tops;
    if (kept || stick || !scroller) return;
    // A tab that is not shown: where it was when it was.
    kept = scroller.clientHeight === 0;
    anchors = anchorsAt(drawn.keys, drawn.tops, kept ? lastTop : scroller.scrollTop);
    anchoredFor = now;
  });

  // After it, before it is painted. Only a new layout places the view: what `place` reads (the
  // scroll position among it) is not followed, or every scroll of the user would be undone.
  $effect(() => {
    void tops;
    if (scroller && scroller.clientHeight > 0) untrack(place);
  });

  function place(): void {
    if (!scroller || rows.length === 0) return;
    // What is read, when it was not taken before this layout came.
    if (!stick && !kept && anchoredFor !== tops) {
      anchors = anchorsAt(drawn.keys, drawn.tops, lastTop);
      anchoredFor = tops;
    }
    const top = stick ? null : anchorTop(anchors, index, tops);
    setTop(top ?? scroller.scrollHeight);
    if (top === null) stick = true;
    else if (kept && atBottom(scroller.scrollTop, scroller.clientHeight, scroller.scrollHeight)) stick = true;
    kept = false;
    drawn = { keys: rows.map((r) => r.key), tops };
    report();
  }

  function measure(node: HTMLElement) {
    observer?.observe(node);
    return {
      destroy: () => observer?.unobserve(node),
    };
  }

  let frame = 0;
  function onscroll(): void {
    if (!scroller || scroller.clientHeight === 0) return;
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
      if (!scroller) return;
      const top = scroller.scrollTop;
      if (!covers(tops, range, top, viewport, overscan / 2)) scrollTop = top;
    });
  }

  function onwheel(event: WheelEvent): void {
    if (event.deltaY < 0) stick = false;
  }

  function keys(event: KeyboardEvent): void {
    if (['PageUp', 'ArrowUp', 'Home'].includes(event.key) && !event.altKey) stick = false;
    onkeydown?.(event);
  }

  /** Brings a row into view; the end is let go. */
  export function scrollToKey(key: string): boolean {
    const i = index.get(key);
    if (i === undefined || !scroller) return false;
    stick = false;
    setTop(Math.max(0, (tops[i] ?? 0) - 96));
    return true;
  }

  /** The row opens or folds now: it keeps its place, also at the end. */
  export function keep(key: string): void {
    const i = index.get(key);
    if (i === undefined || !scroller) return;
    stick = false;
    kept = true;
    anchors = [{ key, offset: (tops[i] as number) - scroller.scrollTop }];
  }

  /** The list takes the keys, where it is. */
  export function focus(): void {
    scroller?.focus({ preventScroll: true });
  }

  /** "To the end". */
  export function scrollToBottom(): void {
    stick = true;
    if (scroller) setTop(scroller.scrollHeight);
    report();
  }

  /** The row's box, when it is in the page. */
  export function element(key: string): HTMLElement | null {
    return scroller?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? null;
  }
</script>

<!-- A scroll container: wheel and keys only tell it that the user scrolls up. It takes focus
     (Tab), so PageUp/PageDown and the arrows scroll it from the keyboard. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<div
  bind:this={scroller}
  class={cn(
    // A scroll region: its focus draws no ring around the transcript.
    'min-h-0 overflow-y-auto [overflow-anchor:none] focus-region',
    className,
  )}
  role="log"
  aria-label={label}
  aria-live="off"
  tabindex="0"
  {@attach edge && scrollEdge}
  {onscroll}
  {onwheel}
  onkeydown={keys}
>
  <div class={cn('relative', innerClass)} style:height="{total}px">
    {#each shown as r, j (r.key)}
      <div
        class={cn('absolute inset-x-0', rowClass)}
        style:top="{tops[range[0] + j]}px"
        data-key={r.key}
        use:measure
      >
        {@render row(r)}
      </div>
    {/each}
  </div>
</div>
