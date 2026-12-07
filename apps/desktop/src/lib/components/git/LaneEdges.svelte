<script lang="ts">
  // What of a row's Graph column shows its lanes' lines (`children`): under an edge of the column
  // that they go on past (`pastEdges`) they fade out over the first `FADE` px of the edge's room and
  // are gone in the rest of it, where a cut node stands pinned; round the node on the row's lane
  // (`hole`: its middle, px from the column's left edge, and how far round it) they are gone too, so
  // the mark and the gap inside a chosen one's ring are clear of them. Nothing is laid over the
  // lines: what is seen there is whatever the row stands on, the pane's frost, the veil under the
  // pointer or the chosen band, in either theme and under any light of the frame. The hole is a
  // clip, cheap to paint; the fade a mask, which costs a layer of its own to paint, so only where the
  // lanes go on past an edge.
  import type { Snippet } from 'svelte';
  import { EDGE, FADE, ROW } from '$lib/git/graph/paths';

  interface Props {
    left: boolean;
    right: boolean;
    hole?: { readonly at: number; readonly r: number } | null;
    children: Snippet;
  }

  let { left, right, hole = null, children }: Props = $props();

  /** Where an edge's room starts to hide the lines, px from the column's edge. */
  const GONE = EDGE - FADE;

  let clip = $derived.by(() => {
    if (!hole) return undefined;
    const { at, r } = hole;
    // Everything round the row, less the circle.
    return `path(evenodd, 'M-1 -1H100000V${ROW + 1}H-1Z M${at - r} ${ROW / 2}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z')`;
  });
  let mask = $derived.by(() => {
    if (!left && !right) return undefined;
    const stops = [
      ...(left ? [`transparent ${GONE}px`, `black ${EDGE}px`] : []),
      ...(right ? [`black calc(100% - ${EDGE}px)`, `transparent calc(100% - ${GONE}px)`] : []),
    ];
    return `linear-gradient(to right, ${stops.join(', ')})`;
  });
</script>

<span
  class="pointer-events-none absolute inset-0"
  style:clip-path={clip}
  style:mask-image={mask}
  data-git-lanes-shown
  data-git-past={[left && 'left', right && 'right'].filter(Boolean).join(' ') || undefined}
>
  {@render children()}
</span>
