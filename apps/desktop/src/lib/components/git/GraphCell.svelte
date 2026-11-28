<script lang="ts">
  // The lanes of one row of the graph and what stands on its lane: a commit's author in the ring of
  // their colour (the user's own profile has its own), as a `ProfileRing` draws it: their picture
  // from the connected host in it, or else their letters on a tint of it; the lane is seen by its
  // line. A merge as a dot, a stash as a box, the uncommitted changes as a dashed ring. Lanes wider
  // than the column move with the column's scroll (`--graph-x`).
  import { ringFit, Tip } from '$lib/components/ui';
  import { Archive } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitProfiles } from '$lib/git-profiles';
  import { personLetters } from '$lib/git-profiles/model';
  import type { Piece } from '$lib/git/graph/layout';
  import { laneColor, laneOf, lanesWidth, nodeX, piecePath, ROW, type GraphNode } from '$lib/git/graph/paths';
  import { identityColor, identityMark, ringColor } from '$lib/identity';

  /** An author's mark, px; its letters are 12 px. */
  const AUTHOR = 20;

  interface Props {
    pieces: readonly Piece[];
    lane: number;
    /** Lanes of the whole graph. */
    lanes: number;
    node: GraphNode;
    /** There are uncommitted changes: their line to HEAD is drawn. */
    work?: boolean;
  }

  let { pieces, lane, lanes, node, work = true }: Props = $props();

  void gitProfiles.ensure();

  let width = $derived(lanesWidth(lanes));
  let shown = $derived(work ? pieces : pieces.filter((p) => !p.work));
  let x = $derived(nodeX(lane));
  let color = $derived(laneColor(lane));

  /** A picture that could not be shown: the letters stand instead. */
  let broken = $state<string | null>(null);

  let author = $derived.by(() => {
    if (node.kind !== 'commit') return null;
    const profile = gitProfiles.ofEmail(node.email);
    const letters = [...(profile?.initials ?? personLetters(node.name || node.email))].slice(0, 2);
    return {
      letters: letters.join(''),
      fit: ringFit(letters, AUTHOR, 12),
      mark: identityMark(profile ? identityColor(profile.color) : ringColor(node.email || node.name)),
      who: [node.name, node.email].filter(Boolean).map(visibleText).join(', '),
      face: node.face && node.face !== broken ? node.face : null,
    };
  });
</script>

<span class="absolute inset-0 overflow-hidden" data-git-lanes-cell>
  <span class="lanes absolute inset-y-0 left-0" style:width="{width}px">
    <svg
      class="absolute inset-0"
      {width}
      height={ROW}
      viewBox="0 0 {width} {ROW}"
      aria-hidden="true"
      data-git-lanes
    >
      {#each shown as piece, i (i)}
        <!-- A dashed line goes on where the row above left it. -->
        <path
          d={piecePath(piece)}
          style:stroke={laneColor(laneOf(piece))}
          stroke-dasharray={piece.dashed ? '3 3' : undefined}
          stroke-dashoffset={piece.dashed && piece.kind !== 'out' ? 3 : undefined}
        />
      {/each}
      {#if node.kind === 'merge'}
        <circle class="merge" cx={x} cy={ROW / 2} r="4.5" style:fill={color} data-git-node="merge" />
      {:else if node.kind === 'work'}
        <circle class="work" cx={x} cy={ROW / 2} r="5" style:stroke={color} data-git-node="work" />
      {/if}
    </svg>
    {#if author}
      <Tip text={author.who}>
        {#snippet children({ props })}
          <span
            {...props}
            role="img"
            aria-label={author.who}
            class={['mark avatar identity-ring', author.face && 'pictured']}
            style:left="{x - AUTHOR / 2}px"
            style:--ring-from={author.mark.ring[0]}
            style:--ring-to={author.mark.ring[1]}
            style:--ring-dark={author.mark.inside.dark.ground}
            style:--ring-ink-dark={author.mark.inside.dark.ink}
            style:--ring-light={author.mark.inside.light.ground}
            style:--ring-ink-light={author.mark.inside.light.ink}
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
        class="mark stash surface-ground text-muted"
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
  .lanes {
    transform: translateX(var(--graph-x, 0px));
  }
  path {
    fill: none;
    stroke-width: 2px;
  }
  .merge {
    stroke: var(--ground);
    stroke-width: 1.5px;
  }
  .work {
    fill: var(--ground);
    stroke-width: 2px;
    stroke-dasharray: 3 2;
  }
  .mark {
    position: absolute;
    display: grid;
    place-items: center;
  }
  .avatar {
    top: 5px;
    width: 20px;
    height: 20px;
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
    top: 6px;
    width: 18px;
    height: 18px;
    border: 1.5px dashed;
    border-radius: 5px;
  }
  @media (forced-colors: active) {
    path,
    .work,
    .mark {
      stroke: CanvasText !important;
      border-color: CanvasText !important;
    }
    .merge {
      fill: CanvasText !important;
    }
  }
</style>
