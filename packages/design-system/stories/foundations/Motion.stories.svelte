<script module lang="ts">
  // Motion (tokens.css `--motion-*`, `--ease-*`; lib's motion.ts repeats what Svelte's transitions
  // need): each time as a bar as long as it lasts, each easing as its curve, and a press that plays
  // them. Less motion (the system's setting) ends them all at once.
  import { defineMeta } from '@storybook/svelte-vite';
  import Switch from '../../src/Switch.svelte';
  import Row from '../parts/Row.svelte';
  import Rows from '../parts/Rows.svelte';
  import { named, ROOT } from './tokens';

  const { Story } = defineMeta({ title: 'Foundations/Motion' });

  const played = $state({ on: false });
  const TIMES = named(ROOT, '--motion-');
  const EASES = named(ROOT, '--ease');
  /** The four numbers of a `cubic-bezier(…)`. */
  const curve = (value: string): number[] =>
    (/cubic-bezier\(([^)]*)\)/.exec(value)?.[1] ?? '0, 0, 1, 1').split(',').map(Number);
</script>

<Story name="Times" asChild>
  <Rows>
    {#each TIMES as time (time.name)}
      <Row name={time.name}>
        <span class="h-3 rounded-2xs bg-info-fill" style:width="calc({parseFloat(time.value)} * 2px)"></span>
        <span class="text-caption text-muted mono">{time.value}</span>
      </Row>
    {/each}
  </Rows>
</Story>

<Story name="Easings" asChild>
  <div class="flex flex-wrap gap-8">
    {#each EASES as ease (ease.name)}
      {@const [x1 = 0, y1 = 0, x2 = 1, y2 = 1] = curve(ease.value)}
      <figure class="grid justify-items-center gap-2">
        <svg viewBox="-0.05 -0.05 1.1 1.1" class="size-40 rounded-md surface-card" aria-hidden="true">
          <g transform="matrix(1 0 0 -1 0 1)">
            <path d="M0 0 L1 1" stroke="var(--line)" stroke-width="0.01" fill="none" />
            <path d="M0 0 C{x1} {y1} {x2} {y2} 1 1" stroke="var(--fg)" stroke-width="0.02" fill="none" />
          </g>
        </svg>
        <figcaption class="grid justify-items-center">
          <span class="text-label mono">{ease.name}</span>
          <span class="text-caption text-muted mono">{ease.value}</span>
        </figcaption>
      </figure>
    {/each}
  </div>
</Story>

<!-- Turn Play on: a bead slides as a switch's does (`--motion-move`, `--ease`); a plate comes in
     (`--motion-enter`, `--ease-enter`) and goes (`--motion-exit`, `--ease-exit`). -->
<Story name="Played" asChild>
  <div class="grid gap-4">
    <Switch label="Play" checked={played.on} onchange={(on) => (played.on = on)} />
    <span class="relative h-control w-80 rounded-full surface-card">
      <span
        class="absolute top-1 left-1 size-6 rounded-full bg-fg"
        style:transform={played.on ? 'translateX(18rem)' : 'none'}
        style:transition="transform var(--motion-move) var(--ease)"
      ></span>
    </span>
    <span
      class="grid h-12 w-64 place-items-center rounded-pop text-label shadow-pop frost-pop"
      style:opacity={played.on ? 1 : 0}
      style:transition={played.on
        ? 'opacity var(--motion-enter) var(--ease-enter)'
        : 'opacity var(--motion-exit) var(--ease-exit)'}
    >
      A menu comes and goes
    </span>
  </div>
</Story>
