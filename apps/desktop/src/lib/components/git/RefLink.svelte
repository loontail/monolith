<script lang="ts">
  // A part of the line from a commit's names to its node: from the pill to the Graph column
  // (GraphRefs), under the lanes to the node and over a left edge's fade (GraphCell). Each is a box
  // of one place and width (`LINK`) and the commit's colour, Find's grey where it does not keep the
  // row (`off`), so that the line has one colour, thickness and height all the way, with no seam
  // where the columns meet, at any scale; under forced colours the system's, as its node's.
  import { LINK } from '$lib/git/graph/paths';

  interface Props {
    /** The colour of the commit's line. */
    color: string;
    /** Find does not keep the row: grey. */
    off?: boolean;
    /** Where it starts and how far it goes, px; or where it ends (`right`). */
    left?: number;
    right?: number;
    width: number;
  }

  let { color, off = false, left, right, width }: Props = $props();
</script>

<span
  class={['link', off && 'off']}
  style:top="{LINK.top}px"
  style:height="{LINK.width}px"
  style:left={left === undefined ? undefined : `${left}px`}
  style:right={right === undefined ? undefined : `${right}px`}
  style:width="{Math.max(0, width)}px"
  style:background-color={off ? 'var(--lane-off)' : color}
  aria-hidden="true"
  data-git-ref-link
></span>

<style>
  .link {
    position: absolute;
    pointer-events: none;
  }
  @media (forced-colors: active) {
    .link {
      forced-color-adjust: none;
      background-color: CanvasText !important;
    }
    /* What Find does not keep: the system's colour of what cannot be used, as its node. */
    .link.off {
      background-color: GrayText !important;
    }
  }
</style>
