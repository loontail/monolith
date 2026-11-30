<script lang="ts">
  // The lanes of one row of the graph and what stands on its lane, as GitKraken draws it: a commit's
  // author in a ring of its line's colour, as their picture from the connected host or else their
  // letters on their own colour (the user's own profile has its own), a merge as a hollow ring of its
  // line's colour, a stash as a box, the uncommitted changes as a dashed ring. The marks stand on the
  // lines with no gap, so a line between two commits is seen whole; the selected row's mark has a ring
  // of the text's colour, parted from it by the row's ground. Lanes wider than the column move with
  // the column's scroll (`--graph-x`). Under Solo or Hide a faint row's mark and the lines from faint
  // commits are drawn faint; the mark keeps a disc of the ground under it, so no line shows through.
  import { ringFit, Tip } from '$lib/components/ui';
  import { Archive } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitProfiles } from '$lib/git-profiles';
  import { personLetters } from '$lib/git-profiles/model';
  import type { Piece } from '$lib/git/graph/layout';
  import { laneColor, lanesWidth, nodeX, ROW, rowStrokes, type GraphNode } from '$lib/git/graph/paths';
  import { identityColor, inkOn, letterGround, ringColor } from '$lib/identity';

  /** An author's mark with its 2 px ring of its line's colour, px; its letters are 12 px (never less). */
  const AUTHOR = 20;
  const LETTERS = 12;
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
    /** Its commit is faint (Solo, Hide): its mark is. */
    faint?: boolean;
    /** The pieces drawn faint: those of lines from faint commits. */
    faintPieces?: ReadonlySet<Piece>;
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
  }: Props = $props();

  void gitProfiles.ensure();

  let width = $derived(lanesWidth(lanes));
  let strokes = $derived(rowStrokes(work ? pieces : pieces.filter((p) => !p.work)));
  let x = $derived(nodeX(lane));
  let color = $derived(laneColor(hue));
  /** Where a dashed line's dashes are at a point `y` down the row, so that they go on from the row above. */
  const phase = (y: number) => (((top + y) % (2 * DASH)) + 2 * DASH) % (2 * DASH);

  /** A picture that could not be shown: the letters stand instead. */
  let broken = $state<string | null>(null);

  let author = $derived.by(() => {
    if (node.kind !== 'commit') return null;
    const profile = gitProfiles.ofEmail(node.email);
    const letters = [...(profile?.initials ?? personLetters(node.name || node.email))].slice(0, 2);
    const ground = letterGround(profile ? identityColor(profile.color) : ringColor(node.email || node.name));
    return {
      letters: letters.join(''),
      fit: ringFit(letters, AUTHOR - 4, LETTERS),
      ground,
      ink: inkOn(ground),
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
            class={['mark avatar', author.face && 'pictured', selected && 'chosen', faint && 'faint-node']}
            style:left="{x - AUTHOR / 2}px"
            style:border-color={color}
            style:background-color={author.ground}
            style:color={author.ink}
            style:--fit={author.fit < 1 ? author.fit.toFixed(2) : undefined}
            data-letters={author.letters}
            data-git-node="commit"
          >
            {#if author.face}
              {@const face = author.face}
              <img src={face} alt="" draggable="false" onerror={() => (broken = face)} data-git-face />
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
    font-size: 12px;
    font-weight: 600;
    line-height: 1;
    letter-spacing: -0.02em;
    white-space: nowrap;
    user-select: none;
  }
  .avatar::before {
    content: attr(data-letters);
    transform: scaleX(var(--fit, 1));
  }
  .avatar.pictured::before {
    content: none;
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
