<script lang="ts">
  // A run of commits Find's Only matches hides, as one row of the graph: how many, and the lines
  // that pass them (fading out at an edge of their column they go on past). It is no commit and
  // cannot be selected; a click shows the run again, off Find's band (Show, under the pointer).
  import { CutText } from '$lib/components/ui';
  import { ChevronsUpDown } from '$lib/components/ui/icons';
  import type { CellRow } from '$lib/git/graph/layout';
  import { laneColor, lanesWidth, pastEdges, ROW, rowStrokes } from '$lib/git/graph/paths';
  import { i18n } from '$lib/i18n/index.svelte';
  import LaneEdges from './LaneEdges.svelte';

  interface Props {
    id: string;
    cells: CellRow;
    /** How far down the list it stands, px: dashes go on from row to row. */
    top: number;
    lanes: number;
    /** The commits it stands for. */
    count: number;
    /** They show again. */
    onshow: () => void;
    /** How far the lanes are scrolled in their column, and its width, px. */
    shift?: number;
    room?: number;
  }

  let { id, cells, top, lanes, count, onshow, shift = 0, room = Infinity }: Props = $props();
  const t = i18n.t;

  const DASH = 3;
  let width = $derived(lanesWidth(lanes));
  let strokes = $derived(rowStrokes(cells.pieces.filter((p) => !p.work)));
  const phase = (y: number) => (((top + y) % (2 * DASH)) + 2 * DASH) % (2 * DASH);
  let label = $derived(t('git.graph.hidden', { n: count.toLocaleString('en') }));
</script>

<!-- svelte-ignore a11y_click_events_have_key_events (Only matches shows them all from the keys) -->
<div
  {id}
  role="option"
  tabindex="-1"
  aria-selected="false"
  aria-label={t('git.graph.hiddenRun', { n: count.toLocaleString('en') })}
  class="run flex h-8 min-w-0 cursor-pointer items-center text-label text-faint select-none"
  onclick={onshow}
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
    <LaneEdges {...pastEdges(shift, width, room)} />
  </span>
  <span class="flex min-w-0 flex-1 items-center gap-1.5 px-2" aria-hidden="true">
    <ChevronsUpDown size={12} class="shrink-0" />
    <!-- As wide as its words, so no tabular digits: the cut is measured without them. -->
    <CutText text={label} />
    <span class="show">{t('git.graph.hiddenShowRun')}</span>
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
  /* A link under the pointer: the whole row is pressed. */
  .show {
    visibility: hidden;
    color: var(--link);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .run:hover {
    --row-veil: var(--hover);
    background: var(--hover);
  }
  .run:hover .show {
    visibility: visible;
  }
  @media (forced-colors: active) {
    path {
      stroke: CanvasText !important;
    }
  }
</style>
