<script lang="ts">
  // A run of commits Find's Only matches hides, as one row of the graph: how many, and the lines
  // that pass them (fading out at an edge of their column they go on past), quieter, each as its
  // tone says (`tonesOf`). It is no commit and cannot be selected; under the pointer it has the rows'
  // veil (`row-hover`) and says Show, pressed it is pressed as they are (`row-press`), and a click
  // shows the run again, grey. The keys at it ring it and say Show too (Enter shows the run).
  import { CutText } from '@monolith/design-system';
  import { ChevronsUpDown } from '@monolith/design-system/icons';
  import type { CellRow } from '$lib/git/graph/layout';
  import { lanesWidth, pastEdges } from '$lib/git/graph/paths';
  import type { Tone } from '$lib/git/graph/tones';
  import { i18n } from '$lib/i18n/index.svelte';
  import LaneEdges from './LaneEdges.svelte';
  import LaneLines from './LaneLines.svelte';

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
    /** How its lines are drawn while Find keeps some rows; without, each in its colour. */
    tones?: readonly Tone[];
    /** The list's keys are at it. */
    cursor?: boolean;
  }

  let {
    id,
    cells,
    top,
    lanes,
    count,
    onshow,
    shift = 0,
    room = Infinity,
    tones,
    cursor = false,
  }: Props = $props();
  const t = i18n.t;

  let width = $derived(lanesWidth(lanes));
  let label = $derived(t('git.graph.hidden', { n: count.toLocaleString('en') }));
</script>

<!-- svelte-ignore a11y_click_events_have_key_events (Only matches shows them all from the keys) -->
<div
  {id}
  role="option"
  tabindex="-1"
  aria-selected="false"
  aria-label={t('git.graph.hiddenRun', { n: count.toLocaleString('en') })}
  class={[
    'run flex h-8 min-w-0 items-center text-label text-faint select-none row-hover row-press',
    cursor && 'focus-cursor',
  ]}
  onclick={onshow}
  data-git-gap={count}
  data-cursor={cursor || undefined}
>
  <span class="shrink-0" style:width="var(--col-refs)"></span>
  <span class="relative h-full shrink-0 overflow-hidden" style:width="var(--col-graph)">
    <LaneEdges {...pastEdges(shift, width, room)}>
      <span class="lanes absolute inset-y-0 left-0" style:width="{width}px">
        <LaneLines pieces={cells.pieces} {tones} {top} {width} work={false} faint />
      </span>
    </LaneEdges>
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
  /* A link under the pointer or the keys: the whole row is pressed. At rest it takes no room. */
  .show {
    display: none;
    flex-shrink: 0;
    color: var(--link);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .run:hover .show,
  :global(:root[data-keys]) .run[data-cursor] .show {
    display: inline;
  }
  /* Its veil ends at the island's inner edge, as a row's does (GraphRow): the island's rim is not
     tinted. */
  :global(:root[data-glass]) .run {
    clip-path: inset(-8px 1px);
  }
</style>
