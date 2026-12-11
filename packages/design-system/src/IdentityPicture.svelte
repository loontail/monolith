<script lang="ts">
  // The picture an e-mail makes (`identityPicture`): a mirrored 5 × 5 grid of cells in one pastel on
  // a near white of its hue, filling whatever holds it (a Git profile's ring, a node of the graph),
  // cut to a circle. Drawn with crisp edges: at 16 px a cell is about 2.5 px, and its edges go to
  // whole pixels instead of blurring. Decoration: what holds it names the person. Only #rrggbb and
  // numbers from `identityPicture` reach the drawing.
  import { identityPicture, PICTURE_BOX } from './base/identity';
  import { cn } from './base/utils';

  interface Props {
    /** Whose picture: an e-mail, or a name where there is none. */
    email: string;
    /** #rrggbb: a Git profile's colour; without one, an author's own hue. */
    color?: string | null;
    class?: string;
  }

  let { email, color = null, class: className }: Props = $props();

  let picture = $derived(identityPicture(email, color));
</script>

<svg
  class={cn('block size-full shrink-0 rounded-full', className)}
  viewBox="0 0 {PICTURE_BOX} {PICTURE_BOX}"
  shape-rendering="crispEdges"
  aria-hidden="true"
  data-identity-picture
>
  <rect width={PICTURE_BOX} height={PICTURE_BOX} fill={picture.ground} />
  <path d={picture.path} fill={picture.ink} />
</svg>
