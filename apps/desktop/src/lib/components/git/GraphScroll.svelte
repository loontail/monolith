<script lang="ts">
  // The scroll bar of a graph's lanes, under their column, when they are wider than it: a strip as
  // high as a bar's (lib/scrollbars.ts draws it there); shift and the wheel, or a wheel that goes
  // sideways, over the lanes of `rows` moves them too. The rows read where the lanes are from
  // `--graph-x` (GraphCell).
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
    const wheel = (event: WheelEvent) => {
      const dx = event.deltaX !== 0 ? event.deltaX : event.shiftKey ? event.deltaY : 0;
      const on = event.target instanceof Element ? event.target.closest('[data-git-lanes-cell]') : null;
      if (dx === 0 || !on || over === 0) return;
      event.preventDefault();
      x = Math.max(0, Math.min(over, x + dx));
    };
    box.addEventListener('wheel', wheel, { passive: false });
    return () => box.removeEventListener('wheel', wheel);
  });
</script>

{#if over > 0}
  <div
    bind:this={strip}
    class="h-2.5 shrink-0 overflow-x-auto overflow-y-hidden"
    style:margin-left="{left}px"
    style:width="{width}px"
    onscroll={() => {
      if (strip) x = strip.scrollLeft;
    }}
    data-git-lanes-scroll
  >
    <div class="h-px" style:width="{lanes}px"></div>
  </div>
{/if}
