<script lang="ts">
  // The scroll bar of a graph's lanes, at their column's foot, when they are wider than it: a strip
  // as high as a bar's, over the rows' last 10 px as the app's scroll bars stand over what they
  // scroll (lib/scrollbars.ts draws it there, also while the wheel moves the lanes), so the rows and
  // their lanes reach the sheet's edge; the rows' list ends that much lower (GraphView). The
  // rows read where the lanes are from `--graph-x` (GraphCell). A gesture of the wheel over the rows
  // keeps to the way it started (`gestureOf`): one that starts clearly sideways, or with Shift,
  // moves the lanes and not the rows; any other is the rows' own, so a trackpad's swipe down never
  // stalls on the little it goes sideways.
  import { gestureOf, type Gesture } from '$lib/git/graph/gesture';
  import { scrollsForUser } from '@monolith/design-system/scrollbars';

  interface Props {
    /** Where the Graph column begins, and its width, px. */
    left: number;
    width: number;
    /** The lanes' width, px. */
    lanes: number;
    /** The rows' scroll box. */
    rows: HTMLElement | undefined;
    /** How far the lanes are scrolled, px. */
    x: number;
  }

  let { left, width, lanes, rows, x = $bindable() }: Props = $props();

  let strip = $state<HTMLElement>();
  let over = $derived(Math.max(0, lanes - width));

  $effect(() => {
    if (x > over) x = over;
  });
  $effect(() => {
    if (strip && Math.abs(strip.scrollLeft - x) >= 1) strip.scrollLeft = x;
  });
  $effect(() => {
    const box = rows;
    if (!box) return;
    let gesture: Gesture | null = null;
    const wheel = (event: WheelEvent) => {
      gesture = gestureOf(gesture, event);
      if (gesture.axis !== 'x' || over === 0) return;
      // The rows do not move under a gesture that goes sideways.
      event.preventDefault();
      // Only its sideways part moves them (a wheel's with Shift): what goes down in it moves nothing.
      const dx = event.deltaX !== 0 ? event.deltaX : event.shiftKey ? event.deltaY : 0;
      if (dx === 0) return;
      if (strip) scrollsForUser(strip);
      x = Math.max(0, Math.min(over, x + dx));
    };
    box.addEventListener('wheel', wheel, { passive: false });
    return () => box.removeEventListener('wheel', wheel);
  });
</script>

{#if over > 0}
  <div
    bind:this={strip}
    class="absolute bottom-0 z-sticky h-2.5 overflow-x-auto overflow-y-hidden"
    style:left="{left}px"
    style:width="{width}px"
    onscroll={() => {
      if (strip) x = strip.scrollLeft;
    }}
    data-git-lanes-scroll
  >
    <div class="h-px" style:width="{lanes}px"></div>
  </div>
{/if}
