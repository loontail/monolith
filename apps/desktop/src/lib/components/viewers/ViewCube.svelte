<script lang="ts">
  // The 3D viewer's orientation cube, top right over the model: it turns with the camera, so it
  // shows where the top and the front are; a click on a face asks for that view, on an edge or a
  // corner for the view between (the frame flies the camera there). The part under the pointer
  // lights on every face it is seen on. Under it Fit, and the button that turns which axis of the
  // file is up. The keys stay the frame's: the arrows turn, Home fits.
  import { IconButton } from '$lib/components/ui';
  import { House, RotateCcw } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ModelUp } from '$lib/viewers/protocol';
  import { cubeFaces, FACE_UNITS, type FaceId, type Toward } from '$lib/viewers/viewCube';

  interface Props {
    /** Where the camera looks from, as the frame says: around the up axis, and down from above. */
    theta: number;
    phi: number;
    up: ModelUp;
    disabled?: boolean;
    onview: (toward: Toward) => void;
    onfit: () => void;
    onturn: () => void;
  }

  let { theta, phi, up, disabled = false, onview, onfit, onturn }: Props = $props();
  const t = i18n.t;

  /** The picture's side and the cube's half side, px: the cube fits whichever way it turns. */
  const SIZE = 76;
  const HALF = 21;
  const WORDS = {
    front: 'model3d.cube.front',
    back: 'model3d.cube.back',
    right: 'model3d.cube.right',
    left: 'model3d.cube.left',
    top: 'model3d.cube.top',
    bottom: 'model3d.cube.bottom',
  } as const satisfies Record<FaceId, string>;

  let faces = $derived(cubeFaces(theta, phi, SIZE, HALF));
  let lit = $state<string | null>(null);

  const zoneAt = (e: Event): string | null =>
    e.target instanceof Element ? e.target.getAttribute('data-zone') : null;

  function onclick(e: MouseEvent): void {
    const key = zoneAt(e);
    if (disabled || key === null) return;
    const [x = 0, y = 0, z = 0] = key.split(',').map(Number);
    onview([x, y, z]);
  }
</script>

<div
  class="pointer-events-none absolute top-[18px] right-[18px] z-bar flex flex-col items-center gap-1.5"
  data-view-cube
>
  <!-- A picture for the pointer: the frame has the keys (the arrows turn, Home fits). -->
  <svg
    width={SIZE}
    height={SIZE}
    viewBox="0 0 {SIZE} {SIZE}"
    class="pointer-events-auto cursor-pointer"
    aria-hidden="true"
    onpointermove={(e) => (lit = zoneAt(e))}
    onpointerleave={() => (lit = null)}
    {onclick}
  >
    {#each faces as face (face.id)}
      <g transform={face.matrix} data-cube-face={face.id}>
        <rect width={FACE_UNITS} height={FACE_UNITS} class="fill-card" />
        {#each face.zones as zone (zone.key)}
          <rect
            x={zone.x}
            y={zone.y}
            width={zone.width}
            height={zone.height}
            class={zone.key === lit && !disabled ? 'fill-selected' : 'fill-transparent'}
            data-zone={zone.key}
          />
        {/each}
        <rect
          width={FACE_UNITS}
          height={FACE_UNITS}
          class="pointer-events-none fill-none stroke-line-strong"
          vector-effect="non-scaling-stroke"
        />
        <!-- In the face's units: about 8 px on the screen, as a drawn label of the cube. -->
        <text
          x={FACE_UNITS / 2}
          y={FACE_UNITS / 2}
          text-anchor="middle"
          dominant-baseline="central"
          font-size="19"
          class="pointer-events-none fill-muted font-semibold uppercase"
        >
          {t(WORDS[face.id])}
        </text>
      </g>
    {/each}
  </svg>
  <!-- The buttons stand 3 px into the box's 8: 4 round, never more than the 5 that leaves. -->
  <div class="pointer-events-auto flex gap-0.5 rounded-md border border-line-strong surface-card p-0.5">
    <IconButton
      size="sm"
      icon={House}
      label={t('model3d.fit')}
      keys={['Home']}
      {disabled}
      corner="xs"
      onclick={onfit}
      data-model-fit
    />
    <IconButton
      size="sm"
      corner="xs"
      icon={RotateCcw}
      label={t('model3d.turnUp', { axis: up.toUpperCase() })}
      {disabled}
      onclick={onturn}
      data-model-up={up}
    />
  </div>
</div>
