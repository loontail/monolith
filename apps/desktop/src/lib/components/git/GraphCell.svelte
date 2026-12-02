<script lang="ts">
  // The lanes of one row of the graph and what stands on its lane: a commit's
  // author in a ring of its line's colour, as their picture from the connected host or else the
  // picture their address makes (`IdentityPicture`; the user's own profile's, in its colour, for any
  // address of it), a merge as a hollow ring of its line's colour, a stash as a box, the uncommitted
  // changes as a dashed ring. The marks stand on the lines with no gap, so a line between two commits
  // is seen whole; the selected row's mark has a ring of the text's colour, parted from it by the row's
  // ground. Lanes wider than the column move with the column's scroll (`--graph-x`). A faint row's mark
  // is drawn faint, and so are the lines it is told of: under Solo or Hide those from faint commits,
  // under Find every line of a faint row; the mark keeps a disc of the ground under it, so no line
  // shows through. A commit with names has a thin line of its colour from the column's left edge to
  // its node, under the lanes: the names' cell draws it on from their pill (GraphRefs).
  import { IdentityPicture, Tip } from '$lib/components/ui';
  import { Archive } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitProfiles } from '$lib/git-profiles';
  import type { Piece } from '$lib/git/graph/layout';
  import {
    LINK_Y,
    laneColor,
    lanesWidth,
    nodeX,
    ROW,
    rowStrokes,
    type GraphNode,
  } from '$lib/git/graph/paths';
  import { identityColor, ringColor } from '$lib/identity';

  /** An author's mark with its 2 px ring of its line's colour, px. */
  const AUTHOR = 20;
  /** A dashed line's dash and gap, px. */
  const DASH = 3;
  /** A merge's ring (its middle, 11 px across, drawn 2 px wide), the changes' dashed one, px. */
  const MERGE = 5.5;
  const WORK = 5;
  /** The selected mark's ring, 2 px off its mark, px wide. */
  const RING = 1.5;
  const GAP = 2;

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
    /** Its commit is faint (Solo, Hide, Find): its mark is. */
    faint?: boolean;
    /** The pieces drawn faint. */
    faintPieces?: ReadonlySet<Piece>;
    /** Names stand at the commit: a line comes to its node from the names' column, under the lanes. */
    named?: boolean;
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
    faint = false,
    faintPieces,
    named = false,
  }: Props = $props();

  void gitProfiles.ensure();

  let width = $derived(lanesWidth(lanes));
  let strokes = $derived(rowStrokes(work ? pieces : pieces.filter((p) => !p.work)));
  let x = $derived(nodeX(lane));
  let color = $derived(laneColor(hue));
  /** Where a dashed line's dashes are at a point `y` down the row, so that they go on from the row above. */
  const phase = (y: number) => (((top + y) % (2 * DASH)) + 2 * DASH) % (2 * DASH);

  /** A host's picture that could not be shown: the made one stands instead. */
  let broken = $state<string | null>(null);

  let author = $derived.by(() => {
    if (node.kind !== 'commit') return null;
    const profile = gitProfiles.ofEmail(node.email);
    return {
      picture: profile?.authorEmail ?? (node.email || node.name),
      color: profile ? identityColor(profile.color) : ringColor(node.email || node.name),
      who: [node.name, node.email].filter(Boolean).map(visibleText).join(', '),
      face: node.face && node.face !== broken ? node.face : null,
    };
  });
</script>

<span class="absolute inset-0 overflow-hidden" data-git-lanes-cell>
  <span class={['lanes absolute inset-y-0 left-0', selected && 'picked']} style:width="{width}px">
    <svg
      class="absolute inset-0"
      {width}
      height={ROW}
      viewBox="0 0 {width} {ROW}"
      aria-hidden="true"
      data-git-lanes
    >
      {#if named}
        <!-- On the pixel row the names' part of it is on (GraphRefs). -->
        <path class={['link', faint && 'faint']} d="M0 {LINK_Y}H{x}" style:stroke={color} data-git-ref-link />
      {/if}
      {#each strokes as stroke, i (i)}
        <path
          class={faintPieces?.has(stroke.piece) ? 'faint' : undefined}
          d={stroke.d}
          style:stroke={laneColor(stroke.hue)}
          stroke-dasharray={stroke.dashed ? `${DASH} ${DASH}` : undefined}
          stroke-dashoffset={stroke.dashed ? phase(stroke.y) : undefined}
        />
      {/each}
      {#if faint && node.kind === 'stash'}
        <rect class="back" x={x - 9} y={7} width={18} height={18} rx={5} />
      {:else if faint}
        <circle
          class="back"
          cx={x}
          cy={ROW / 2}
          r={node.kind === 'commit' ? AUTHOR / 2 : (node.kind === 'merge' ? MERGE : WORK) + 1}
        />
      {/if}
      {#if node.kind === 'merge' || node.kind === 'work'}
        {@const r = node.kind === 'merge' ? MERGE : WORK}
        {#if selected}
          <circle class="gap" cx={x} cy={ROW / 2} r={r + 1 + GAP / 2} />
          <circle class="ring" cx={x} cy={ROW / 2} r={r + 1 + GAP + RING / 2} data-git-ring />
        {/if}
        <circle
          class={[node.kind, faint && 'faint-node']}
          cx={x}
          cy={ROW / 2}
          {r}
          style:stroke={color}
          data-git-node={node.kind}
        />
      {/if}
    </svg>
    {#if author}
      <Tip text={author.who}>
        {#snippet children({ props })}
          <span
            {...props}
            role="img"
            aria-label={author.who}
            class={['mark avatar', selected && 'chosen', faint && 'faint-node']}
            style:left="{x - AUTHOR / 2}px"
            style:border-color={color}
            data-git-node="commit"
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
        class={['mark stash surface-ground text-muted', selected && 'chosen', faint && 'faint-node']}
        style:left="{x - 9}px"
        style:border-color={color}
        data-git-node="stash"
      >
        <Archive size={12} />
      </span>
    {/if}
  </span>
</span>

<style>
  /* The gap round a mark is of the row's own ground: the selected row's is the selected one. */
  .lanes {
    transform: translateX(var(--graph-x, 0px));
    --gap: var(--ground);
  }
  .lanes.picked {
    --gap: var(--selected);
  }
  path {
    fill: none;
    stroke-width: 2px;
  }
  path.faint {
    opacity: 0.28;
  }
  /* The line from the names: thinner than a lane's, so it is not taken for one. */
  path.link {
    stroke-width: 1px;
  }
  .faint-node {
    opacity: 0.35;
  }
  .back {
    fill: var(--gap);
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
  .stash {
    top: 7px;
    width: 18px;
    height: 18px;
    border: 1.5px dashed;
    border-radius: 5px;
  }
  .chosen {
    box-shadow:
      0 0 0 2px var(--gap),
      0 0 0 3.5px var(--fg);
  }
  @media (forced-colors: active) {
    path,
    .merge,
    .work,
    .ring,
    .mark {
      stroke: CanvasText !important;
      border-color: CanvasText !important;
    }
    .merge,
    .work {
      fill: Canvas !important;
    }
  }
</style>
