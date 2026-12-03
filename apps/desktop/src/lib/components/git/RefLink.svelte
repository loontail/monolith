<script lang="ts">
  // A part of the line from a commit's names to its node: from the pill to the Graph column
  // (GraphRefs), under the lanes to the node and over a left edge's fade (GraphCell). Each is a box
  // of one place and width (`LINK`) and the commit's colour, so that the line has one colour,
  // thickness and height all the way, with no seam where the columns meet, at any scale.
  import { LINK } from '$lib/git/graph/paths';

  interface Props {
    /** The colour of the commit's line (grey off what Find keeps). */
    color: string;
    /** Where it starts and how far it goes, px; or where it ends (`right`). */
    left?: number;
    right?: number;
    width: number;
  }

  let { color, left, right, width }: Props = $props();
</script>

<span
  class="link"
  style:top="{LINK.top}px"
  style:height="{LINK.width}px"
  style:left={left === undefined ? undefined : `${left}px`}
  style:right={right === undefined ? undefined : `${right}px`}
  style:width="{Math.max(0, width)}px"
  style:background-color={color}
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
  }
</style>
