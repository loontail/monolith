<script lang="ts">
  // The lanes of one row of the graph and what stands on its lane: a commit's
  // author in a ring of its line's colour, as their picture from the connected host or else the
  // picture their address makes (`IdentityPicture`; the user's own profile's, in its colour, for any
  // address of it), a merge as a hollow ring of its line's colour, a stash as a box, the uncommitted
  // changes as a dashed ring. The marks stand on the lines with no gap, so a line between two commits
  // is seen whole; the selected row's mark has a ring of the text's colour, parted from it by the row's
  // ground (`--row-ground`, set by the row; else the surface). Lanes wider than the column move with
  // the column's scroll (`--graph-x`, and `shift` for the node); at an edge they go on past, the lines
  // fade out under it and a node cut out of the column, or under the edge, stands pinned there with a
  // short line of its lane's colour on the side it is, moving with its lane until it gets there. A
  // commit with names has a thin line of its colour from the column's left edge to its node, under
  // the lanes and over a left edge's fade, going on from the names' cell (`RefLink`, GraphRefs).
  // A row Find does not keep (`off`) loses its colour: its node, ring and line from the names grey,
  // the author's picture in greys; each line as its tone says (`tonesOf`): in its colour, grey, or
  // turning from one to the other along its stroke. Every grey is solid: crossing lines make no blots.
  import { IdentityPicture, Tip } from '$lib/components/ui';
  import { Archive } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitProfiles } from '$lib/git-profiles';
  import type { Piece } from '$lib/git/graph/layout';
  import { EDGE, laneColor, lanesWidth, nodeAt, pastEdges, ROW, type GraphNode } from '$lib/git/graph/paths';
  import type { Tone } from '$lib/git/graph/tones';
  import { identityColor } from '$lib/identity';
  import LaneEdges from './LaneEdges.svelte';
  import LaneLines from './LaneLines.svelte';
  import RefLink from './RefLink.svelte';

  /** An author's mark with its 2 px ring of its line's colour, px. */
  const AUTHOR = 20;
  /** A stash's box, px. */
  const STASH = 18;
  /** A merge's ring (its middle, 11 px across, drawn 2 px wide), the changes' dashed one, px. */
  const MERGE = 5.5;
  const WORK = 5;
  /** The selected mark's ring, 2 px off its mark, px wide. */
  const RING = 1.5;
  const GAP = 2;
  /** What Find does not keep is drawn in. */
  const OFF = 'var(--lane-off)';

  interface Props {
    pieces: readonly Piece[];
    /** How far down the list the row stands, px: dashes go on from row to row. */
    top?: number;
    lane: number;
    /** The colour of the node's line. */
    hue: number;
    /** Lanes of the whole graph. */
    lanes: number;
    node: GraphNode;
    /** There are uncommitted changes: their line to HEAD is drawn. */
    work?: boolean;
    /** The row is selected: its mark has a ring. */
    selected?: boolean;
    /** How far the lanes are scrolled in their column, px (`--graph-x` is its negative). */
    shift?: number;
    /** The column's width, px; without it the lanes are never cut. */
    room?: number;
    /** Names stand at the commit: a line comes to its node from the names' column, under the lanes. */
    named?: boolean;
    /** Find does not keep the row: its node is grey. */
    off?: boolean;
    /** The tones of `pieces`, in their order; without, each in its colour. */
    tones?: readonly Tone[];
  }

  let {
    pieces,
    top = 0,
    lane,
    hue,
    lanes,
    node,
    work = true,
    selected = false,
    shift = 0,
    room = Infinity,
    named = false,
    off = false,
    tones,
  }: Props = $props();

  void gitProfiles.ensure();

  let width = $derived(lanesWidth(lanes));
  let past = $derived(pastEdges(shift, width, room));
  /** Where the node's middle stands in the column, and the edge it is pinned at. */
  let place = $derived(nodeAt(lane, shift, room, past));
  let x = $derived(place.at);
  let color = $derived(off ? OFF : laneColor(hue));

  /** A host's picture that could not be shown: the made one stands instead. */
  let broken = $state<string | null>(null);

  let author = $derived.by(() => {
    if (node.kind !== 'commit') return null;
    const profile = gitProfiles.ofEmail(node.email);
    return {
      picture: profile?.authorEmail ?? (node.email || node.name),
      color: profile ? identityColor(profile.color) : null,
      who: [node.name, node.email].filter(Boolean).map(visibleText).join(', '),
      face: node.face && node.face !== broken ? node.face : null,
    };
  });
</script>

<span class="cell absolute inset-0 overflow-hidden" data-git-lanes-cell>
  {#if named}
    <!-- From the column's left edge (or the end of its part over the left edge's fade) to the node,
         under the lanes: the parts abut, so none is drawn over another. -->
    {@const from = past.left ? Math.min(EDGE, x) : 0}
    {#if x > from}<RefLink {color} {off} left={from} width={x - from} />{/if}
  {/if}
  <span class="lanes absolute inset-y-0 left-0" style:width="{width}px">
    <LaneLines {pieces} {tones} {top} {width} {work} />
  </span>
  <LaneEdges {...past} />
  {#if named && past.left}
    <!-- The line from the names goes on over the left edge's fade, under the node and its line. -->
    <RefLink {color} {off} left={0} width={Math.min(EDGE, x)} />
  {/if}
  {#if node.kind === 'merge' || node.kind === 'work'}
    {@const r = node.kind === 'merge' ? MERGE : WORK}
    <svg
      class="node"
      style:left="{x - ROW / 2}px"
      width={ROW}
      height={ROW}
      viewBox="0 0 {ROW} {ROW}"
      aria-hidden="true"
    >
      {#if selected}
        <circle class="gap" cx={ROW / 2} cy={ROW / 2} r={r + 1 + GAP / 2} />
        <circle class="ring" cx={ROW / 2} cy={ROW / 2} r={r + 1 + GAP + RING / 2} data-git-ring />
      {/if}
      <circle
        class={[node.kind, off && 'off']}
        cx={ROW / 2}
        cy={ROW / 2}
        {r}
        style:stroke={color}
        data-git-node={node.kind}
        data-git-pinned={place.pinned ?? undefined}
      />
    </svg>
  {:else if author}
    <Tip text={author.who}>
      {#snippet children({ props })}
        <span
          {...props}
          role="img"
          aria-label={author.who}
          class={['mark avatar', selected && 'chosen', off && 'off']}
          style:left="{x - AUTHOR / 2}px"
          style:border-color={color}
          data-git-node="commit"
          data-git-pinned={place.pinned ?? undefined}
        >
          {#if author.face}
            {@const face = author.face}
            <img src={face} alt="" draggable="false" onerror={() => (broken = face)} data-git-face />
          {:else}
            <IdentityPicture email={author.picture} color={author.color} />
          {/if}
        </span>
      {/snippet}
    </Tip>
  {:else if node.kind === 'stash'}
    <span
      class={['mark stash', off ? 'off text-disabled' : 'text-muted', selected && 'chosen']}
      style:left="{x - STASH / 2}px"
      style:border-color={color}
      data-git-node="stash"
      data-git-pinned={place.pinned ?? undefined}
    >
      <Archive size={12} />
    </span>
  {/if}
  {#if place.pinned}
    <span class={['bar', place.pinned, off && 'off']} style:background-color={color} aria-hidden="true"
    ></span>
  {/if}
</span>

<style>
  /* The gap round a mark is of the row's own ground: the selected row's, or the graph's. */
  .cell {
    --gap: var(--row-ground, var(--surface));
  }
  .lanes {
    transform: translateX(var(--graph-x, 0px));
  }
  .node {
    position: absolute;
    top: 0;
  }
  .merge,
  .work {
    fill: var(--gap);
    stroke-width: 2px;
  }
  .work {
    stroke-dasharray: 3 2;
  }
  .gap {
    fill: none;
    stroke: var(--gap);
    stroke-width: 2px;
  }
  .ring {
    fill: none;
    stroke: var(--fg);
    stroke-width: 1.5px;
  }
  .mark {
    position: absolute;
    display: grid;
    place-items: center;
  }
  .avatar {
    top: 6px;
    width: 20px;
    height: 20px;
    border: 2px solid;
    border-radius: 9999px;
    background-color: var(--gap);
    user-select: none;
  }
  .avatar img {
    width: 100%;
    height: 100%;
    border-radius: 9999px;
    object-fit: cover;
  }
  /* An author Find does not keep: their picture in greys, quieter, on the ring's own ground. */
  .avatar.off > :global(*) {
    filter: grayscale(1);
    opacity: 0.5;
  }
  .stash {
    top: 7px;
    width: 18px;
    height: 18px;
    border: 1.5px dashed;
    border-radius: 5px;
    background-color: var(--gap);
  }
  .chosen {
    box-shadow:
      0 0 0 2px var(--gap),
      0 0 0 3.5px var(--fg);
  }
  /* A pinned node's line, at the edge on the side its lane is. */
  .bar {
    position: absolute;
    top: 8px;
    width: 3px;
    height: 16px;
    border-radius: 2px;
  }
  .bar.right {
    right: 3px;
  }
  .bar.left {
    left: 3px;
  }
  @media (forced-colors: active) {
    .merge,
    .work,
    .ring,
    .mark {
      stroke: CanvasText !important;
      border-color: CanvasText !important;
    }
    /* What Find does not keep: the system's colour of what cannot be used. */
    .merge.off,
    .work.off,
    .mark.off {
      stroke: GrayText !important;
      border-color: GrayText !important;
    }
    .merge,
    .work {
      fill: Canvas !important;
    }
    .bar {
      forced-color-adjust: none;
      background-color: CanvasText !important;
    }
    .bar.off {
      background-color: GrayText !important;
    }
  }
</style>
