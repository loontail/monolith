<script lang="ts">
  // A run of commits Find hides, as one row of the graph: how many, and the lines that pass them.
  // It is no commit and cannot be chosen.
  import { ChevronsUpDown } from '$lib/components/ui/icons';
  import type { CellRow } from '$lib/git/graph/layout';
  import { laneColor, lanesWidth, ROW, rowStrokes } from '$lib/git/graph/paths';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    id: string;
    cells: CellRow;
    /** How far down the list it stands, px: dashes go on from row to row. */
    top: number;
    lanes: number;
    /** The commits it stands for. */
    count: number;
  }

  let { id, cells, top, lanes, count }: Props = $props();
  const t = i18n.t;

  const DASH = 3;
  let width = $derived(lanesWidth(lanes));
  let strokes = $derived(rowStrokes(cells.pieces.filter((p) => !p.work)));
  const phase = (y: number) => (((top + y) % (2 * DASH)) + 2 * DASH) % (2 * DASH);
  let label = $derived(t('git.graph.hidden', { n: count.toLocaleString('en') }));
</script>

<div
  {id}
  role="option"
  tabindex="-1"
  aria-selected="false"
  aria-disabled="true"
  aria-label={label}
  class="flex h-8 min-w-0 items-center text-label text-faint"
  data-git-gap={count}
>
  <span class="shrink-0" style:width="var(--col-refs)"></span>
  <span class="relative h-full shrink-0 overflow-hidden" style:width="var(--col-graph)">
    <span class="lanes absolute inset-y-0 left-0" style:width="{width}px">
      <svg class="absolute inset-0" {width} height={ROW} viewBox="0 0 {width} {ROW}" aria-hidden="true">
        {#each strokes as stroke, i (i)}
          <path
            d={stroke.d}
            style:stroke={laneColor(stroke.hue)}
            stroke-dasharray={stroke.dashed ? `${DASH} ${DASH}` : undefined}
            stroke-dashoffset={stroke.dashed ? phase(stroke.y) : undefined}
          />
        {/each}
      </svg>
    </span>
  </span>
  <span class="flex min-w-0 flex-1 items-center gap-1.5 px-2" aria-hidden="true">
    <ChevronsUpDown size={12} class="shrink-0" />
    <span class="truncate tabular-nums">{label}</span>
  </span>
</div>

<style>
  .lanes {
    transform: translateX(var(--graph-x, 0px));
  }
  path {
    fill: none;
    stroke-width: 2px;
    opacity: 0.6;
  }
  @media (forced-colors: active) {
    path {
      stroke: CanvasText !important;
    }
  }
</style>
