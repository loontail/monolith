<script lang="ts">
  // The lines of one row of a tree: for every level above it that goes on
  // below, a bar; for its own the corner that leads to its mark, ending 3 px before what the mark
  // draws (a spinner's ring), and, unless it is the last, the bar. Row under row they are one
  // unbroken line from the parent's mark to the last child. Their colour is `--tree-line` where a row
  // sets it.
  import type { TreeLinesProps } from './types';

  let { level, bars, last }: TreeLinesProps = $props();

  /** The line of a level hangs under the middle of its parent's mark. */
  const x = (of: number) => 20 + 33 * (of - 1);
</script>

<!-- No box of its own: in a row the gap would count it. -->
<span class="contents" aria-hidden="true">
  {#each bars as bar, i (i)}
    {#if bar}<span class="bar" style:left="{x(i + 1)}px"></span>{/if}
  {/each}
  <span class="corner" style:left="{x(level)}px"></span>
  {#if !last}<span class="bar" style:left="{x(level)}px"></span>{/if}
</span>

<style>
  .bar {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: var(--tree-line, var(--line-strong));
    pointer-events: none;
  }
  /* To the child's mark (26 px on, a 16 px box whose ring starts 2 px in), less 3. */
  .corner {
    position: absolute;
    top: 0;
    width: 25px;
    height: 17px;
    border: solid var(--tree-line, var(--line-strong));
    border-width: 0 0 2px 2px;
    border-bottom-left-radius: 8px;
    pointer-events: none;
  }
</style>
