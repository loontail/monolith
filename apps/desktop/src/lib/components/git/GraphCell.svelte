<script lang="ts">
  // The lanes of one row of the graph and what stands on its lane: a commit's
  // author in a ring of its line's colour, as their picture from the connected host or else the
  // picture their address makes (`IdentityPicture`; the user's own profile's, in its colour, for any
  // address of it), a merge as a hollow ring of its line's colour, a stash as a box, the uncommitted
  // changes as a dashed ring. The marks stand on the lines with no gap, so a line between two commits
  // is seen whole; the selected row's mark has a ring of the text's colour, 2 px off it. The lines
  // stop at the mark's edge, or at the ring's, and nothing is painted inside: a hollow mark and the
  // gap inside the ring show the row's own ground, whatever it is (`LaneEdges`). Lanes wider than the
  // column move with the column's scroll (`--graph-x`, and `shift` for the node); at an edge they go
  // on past, the lines fade out under it and a node cut out of the column, or under the edge, stands
  // pinned there with a short line of its lane's colour on the side it is, moving with its lane until
  // it gets there. A commit with names has a thin line of its colour from the column's left edge to
  // its node's edge, under the lanes, going on from the names' cell (`RefLink`, GraphRefs).
  // A row Find does not keep (`off`) loses its colour: its node, ring and line from the names grey,
  // the author's picture in greys; each line as its tone says (`tonesOf`): in its colour, grey, or
  // turning from one to the other along its stroke. Every grey is solid: crossing lines make no blots.
  // What runs on the node (`live`) turns as a spinner of its line's colour where the selected ring
  // stands, in its stead; what went well there spreads one ring of it; what failed rims it in red.
  import { IdentityPicture, Tip } from '@monolith/design-system';
  import { Archive } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { gitProfiles } from '$lib/git-profiles';
  import type { Piece } from '$lib/git/graph/layout';
  import { laneColor, lanesWidth, nodeAt, pastEdges, ROW, type GraphNode } from '$lib/git/graph/paths';
  import type { Tone } from '$lib/git/graph/tones';
  import { identityColor } from '@monolith/design-system/identity';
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
    /** What runs on it, went well a moment ago or failed. */
    live?: 'running' | 'done' | 'failed' | null;
    /** What shows it: a failure's popup hangs from it. */
    liveAt?: HTMLElement | null;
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
    live = null,
    liveAt = $bindable(null),
  }: Props = $props();

  void gitProfiles.ensure();

  let width = $derived(lanesWidth(lanes));
  let past = $derived(pastEdges(shift, width, room));
  /** Where the node's middle stands in the column, and the edge it is pinned at. */
  let place = $derived(nodeAt(lane, shift, room, past));
  let x = $derived(place.at);
  let color = $derived(off ? OFF : laneColor(hue));
  /**
   * How far from the node's middle the lines stop, px: the outer edge of its mark (a ring's stroke
   * 2 px wide about its radius), or of the ring a selected one has, 2 px off it.
   */
  let hole = $derived(
    (node.kind === 'merge'
      ? MERGE + 1
      : node.kind === 'work'
        ? WORK + 1
        : node.kind === 'stash'
          ? STASH / 2
          : AUTHOR / 2) + (selected || live !== null ? GAP + RING : 0),
  );

  /** The mark's own width, px: what is live stands round it where the selected ring does. */
  let mark = $derived(
    node.kind === 'merge'
      ? 2 * (MERGE + 1)
      : node.kind === 'work'
        ? 2 * (WORK + 1)
        : node.kind === 'stash'
          ? STASH
          : AUTHOR,
  );
  let around = $derived(mark + 2 * (GAP + RING));
  /** The selected ring, but where a spinner turns in its place. */
  let ringed = $derived(selected && live !== 'running');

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
  {#if named && x > hole}
    <!-- From the column's left edge to the node's edge, under the lanes: where they fade out under
         the left edge it goes on, seen. -->
    <RefLink {color} {off} left={0} width={x - hole} />
  {/if}
  <LaneEdges {...past} hole={{ at: x, r: hole }}>
    <span class="lanes absolute inset-y-0 left-0" style:width="{width}px">
      <LaneLines {pieces} {tones} {top} {width} {work} />
    </span>
  </LaneEdges>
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
      {#if ringed}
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
          class={['mark avatar', ringed && 'chosen', off && 'off']}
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
      class={['mark stash', off ? 'off text-disabled' : 'text-muted', ringed && 'chosen']}
      style:left="{x - STASH / 2}px"
      style:border-color={color}
      data-git-node="stash"
      data-git-pinned={place.pinned ?? undefined}
    >
      <Archive size={12} />
    </span>
  {/if}
  {#if live}
    <span
      bind:this={liveAt}
      class={['live', live]}
      style:left="{x - around / 2}px"
      style:top="{(ROW - around) / 2}px"
      style:width="{around}px"
      style:height="{around}px"
      style:--node-line={color}
      aria-hidden="true"
      data-git-node-live={live}
    ></span>
  {/if}
  {#if place.pinned}
    <span class={['bar', place.pinned, off && 'off']} style:background-color={color} aria-hidden="true"
    ></span>
  {/if}
</span>

<style>
  .lanes {
    transform: translateX(var(--graph-x, 0px));
  }
  .node {
    position: absolute;
    top: 0;
  }
  /* Hollow: the lines stop at its edge, the row's ground is seen inside. */
  .merge,
  .work {
    fill: none;
    stroke-width: 2px;
  }
  .work {
    stroke-dasharray: 3 2;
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
    user-select: none;
  }
  .avatar img {
    width: 100%;
    height: 100%;
    border-radius: 9999px;
    object-fit: cover;
  }
  /* An author Find does not keep: their picture in greys, quieter, on the row's own ground. */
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
  }
  /* The selected mark's ring, the row's ground between the two. */
  .chosen {
    outline: 1.5px solid var(--fg);
    outline-offset: 2px;
  }
  /* What runs on it: an arc of its line's colour where the selected ring stands, turning. */
  .live {
    position: absolute;
    border-radius: 9999px;
    pointer-events: none;
  }
  .live.running {
    color: var(--node-line);
    border: 2px solid var(--live-track);
    border-top-color: var(--node-line);
    animation: node-turn 1.1s linear infinite;
  }
  @keyframes node-turn {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
  /* It went well: one ring of its colour spreads and goes. */
  .live.done {
    animation: node-ring var(--motion-ring) var(--ease-exit) 1 both;
  }
  @keyframes node-ring {
    from {
      box-shadow: 0 0 0 1.5px var(--node-line);
    }
    to {
      box-shadow: 0 0 0 6px transparent;
    }
  }
  .live.failed {
    border: 1.5px solid var(--error-fill);
  }
  @media (prefers-reduced-motion: reduce) {
    .live.running {
      animation: none;
    }
    .live.done {
      animation: none;
    }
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
    .bar {
      forced-color-adjust: none;
      background-color: CanvasText !important;
    }
    .bar.off {
      background-color: GrayText !important;
    }
  }
</style>
