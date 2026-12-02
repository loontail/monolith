<script lang="ts">
  // The edges of a row's Graph column that the lanes go on past (`pastEdges`): the lines fade out
  // under them into the row's ground (`--row-ground`, else the surface), with its veil while the
  // pointer is over it (`--row-veil`). In the rest of an edge's room a cut node stands pinned.
  import { EDGE, FADE } from '$lib/git/graph/paths';

  let { left, right }: { left: boolean; right: boolean } = $props();
</script>

{#if left}
  <span class="edge left" style:width="{EDGE}px" style:--fade="{FADE}px" aria-hidden="true"></span>
{/if}
{#if right}
  <span class="edge right" style:width="{EDGE}px" style:--fade="{FADE}px" aria-hidden="true"></span>
{/if}

<style>
  .edge {
    --under: var(--row-ground, var(--surface));
    --veil: var(--row-veil, transparent);
    position: absolute;
    top: 0;
    bottom: 0;
    pointer-events: none;
  }
  .right {
    right: 0;
    background:
      linear-gradient(to right, transparent, var(--veil) var(--fade)),
      linear-gradient(to right, transparent, var(--under) var(--fade));
  }
  .left {
    left: 0;
    background:
      linear-gradient(to left, transparent, var(--veil) var(--fade)),
      linear-gradient(to left, transparent, var(--under) var(--fade));
  }
</style>
