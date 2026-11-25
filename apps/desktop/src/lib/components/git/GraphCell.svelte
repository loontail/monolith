<script lang="ts">
  // The lanes of one row of the graph (docs/design/redesign/git.md 2.5, 5.4).
  import type { Piece } from '$lib/git/graph/layout';
  import {
    columnWidth,
    laneColor,
    MAX_LANES,
    nodeX,
    outer,
    OVERHANG,
    piecePath,
    pitchFor,
    ROW,
  } from '$lib/git/graph/paths';

  interface Props {
    pieces: readonly Piece[];
    lane: number;
    /** Lanes of the whole graph. */
    lanes: number;
    /** The uncommitted changes. */
    work?: boolean;
  }

  let { pieces, lane, lanes, work = false }: Props = $props();

  let pitch = $derived(pitchFor(lanes));
  let width = $derived(columnWidth(lanes) + OVERHANG);
  let shown = $derived(pieces.filter((p) => outer(p) < MAX_LANES));
</script>

<svg
  class="absolute top-0"
  style:left="-{OVERHANG}px"
  {width}
  height={ROW}
  viewBox="0 0 {width} {ROW}"
  aria-hidden="true"
  data-git-lanes
>
  {#each shown as piece, i (i)}
    <!-- A dashed line goes on where the row above left it. -->
    <path
      d={piecePath(piece, pitch)}
      style:stroke={laneColor(outer(piece))}
      stroke-dasharray={piece.dashed ? '3 3' : undefined}
      stroke-dashoffset={piece.dashed && piece.kind !== 'out' ? 3 : undefined}
    />
  {/each}
  {#if lane < MAX_LANES}
    <circle
      class={work ? 'work' : 'node'}
      cx={nodeX(lane, pitch)}
      cy={ROW / 2}
      r={work ? 5 : 5.5}
      style:fill={work ? undefined : laneColor(lane)}
      style:stroke={work ? laneColor(lane) : undefined}
    />
  {/if}
</svg>

<style>
  path {
    fill: none;
    stroke-width: 2px;
  }
  .node {
    stroke: var(--ground);
    stroke-width: 1.5px;
  }
  .work {
    fill: var(--ground);
    stroke-width: 2px;
    stroke-dasharray: 3 2;
  }
  @media (forced-colors: active) {
    path,
    .work {
      stroke: CanvasText !important;
    }
    .node {
      fill: CanvasText !important;
    }
  }
</style>
