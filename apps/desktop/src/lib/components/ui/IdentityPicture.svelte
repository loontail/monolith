<script lang="ts">
  // The picture an e-mail makes (`identityPicture`): a ground and a turned square, a circle and a bar
  // or a dot in tones of a colour, filling whatever holds it (a Git profile's ring, a node of the
  // graph), cut to a circle. Decoration: what holds it names the person. Only #rrggbb from
  // `identityPicture` reaches a fill.
  import { identityPicture, PICTURE_BOX } from '$lib/identity';
  import { cn } from '$lib/utils';

  interface Props {
    /** Whose picture: an e-mail, or a name where there is none. */
    email: string;
    /** #rrggbb: a Git profile's colour, or an author's `ringColor`. */
    color: string;
    class?: string;
  }

  let { email, color, class: className }: Props = $props();

  let picture = $derived(identityPicture(email, color));
  const middle = PICTURE_BOX / 2;
</script>

<svg
  class={cn('block size-full shrink-0 rounded-full', className)}
  viewBox="0 0 {PICTURE_BOX} {PICTURE_BOX}"
  aria-hidden="true"
  data-identity-picture
>
  <rect width={PICTURE_BOX} height={PICTURE_BOX} fill={picture.ground} />
  {#each picture.shapes as shape, i (i)}
    {#if shape.kind === 'square'}
      <rect
        x={shape.cx - shape.side / 2}
        y={shape.cy - shape.side / 2}
        width={shape.side}
        height={shape.side}
        transform="rotate({shape.angle} {shape.cx} {shape.cy})"
        fill={shape.fill}
      />
    {:else if shape.kind === 'circle'}
      <circle cx={shape.cx} cy={shape.cy} r={shape.r} fill={shape.fill} />
    {:else}
      <rect
        x={-PICTURE_BOX / 4}
        y={shape.y}
        width={PICTURE_BOX * 1.5}
        height={shape.height}
        transform="rotate({shape.angle} {middle} {middle})"
        fill={shape.fill}
      />
    {/if}
  {/each}
</svg>
