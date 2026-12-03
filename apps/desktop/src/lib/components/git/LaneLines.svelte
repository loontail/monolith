<script lang="ts">
  // The lines of one row of the graph, in the order they are drawn (`rowStrokes`), each as its tone
  // says (`tonesOf`): in its line's colour, in Find's grey (`--lane-off`, solid, so crossing lines
  // make no blots), or turning from one to the other down its piece (a bend's level part is at its
  // end's colour). A dashed line's dashes go on from the row above.
  import type { Piece } from '$lib/git/graph/layout';
  import { laneColor, ROW, rowStrokes } from '$lib/git/graph/paths';
  import type { Tone } from '$lib/git/graph/tones';

  /** A dashed line's dash and gap, px. */
  const DASH = 3;
  const OFF = 'var(--lane-off)';

  interface Props {
    pieces: readonly Piece[];
    /** The tones of `pieces`, in their order; without, each in its colour. */
    tones?: readonly Tone[];
    /** How far down the list the row stands, px. */
    top?: number;
    /** The lanes' width, px. */
    width: number;
    /** The line of the uncommitted changes is drawn. */
    work?: boolean;
    /** A run of hidden commits: its lines quieter. */
    faint?: boolean;
  }

  let { pieces, tones, top = 0, width, work = true, faint = false }: Props = $props();
  const uid = $props.id();

  let strokes = $derived(
    rowStrokes(work ? pieces : pieces.filter((p) => !p.work)).map((stroke, i) => {
      const tone = tones?.[pieces.indexOf(stroke.piece)] ?? 'on';
      const color = laneColor(stroke.hue);
      const { kind } = stroke.piece;
      return {
        ...stroke,
        tone,
        id: `${uid}-${i}`,
        from: tone === 'rise' || tone === 'off' ? OFF : color,
        to: tone === 'fade' || tone === 'off' ? OFF : color,
        y1: kind === 'out' ? ROW / 2 : 0,
        y2: kind === 'into' ? ROW / 2 : ROW,
      };
    }),
  );
  let turning = $derived(strokes.filter((s) => s.tone === 'fade' || s.tone === 'rise'));
  const phase = (y: number) => (((top + y) % (2 * DASH)) + 2 * DASH) % (2 * DASH);
</script>

<svg
  class={['absolute inset-0', faint && 'faint']}
  {width}
  height={ROW}
  viewBox="0 0 {width} {ROW}"
  aria-hidden="true"
  data-git-lanes
>
  {#if turning.length > 0}
    <defs>
      {#each turning as stroke (stroke.id)}
        <linearGradient
          id={stroke.id}
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1={stroke.y1}
          x2="0"
          y2={stroke.y2}
        >
          <stop offset="0" style:stop-color={stroke.from} />
          <stop offset="1" style:stop-color={stroke.to} />
        </linearGradient>
      {/each}
    </defs>
  {/if}
  {#each strokes as stroke (stroke.id)}
    <path
      class={stroke.tone === 'off' ? 'off' : undefined}
      d={stroke.d}
      style:stroke={stroke.from === stroke.to ? stroke.from : `url(#${stroke.id})`}
      stroke-dasharray={stroke.dashed ? `${DASH} ${DASH}` : undefined}
      stroke-dashoffset={stroke.dashed ? phase(stroke.y) : undefined}
      data-git-tone={stroke.tone === 'on' ? undefined : stroke.tone}
    />
  {/each}
</svg>

<style>
  path {
    fill: none;
    stroke-width: 2px;
  }
  .faint path {
    opacity: 0.6;
  }
  @media (forced-colors: active) {
    path {
      stroke: CanvasText !important;
    }
    /* What Find does not keep: the system's colour of what cannot be used. */
    path.off {
      stroke: GrayText !important;
    }
  }
</style>
