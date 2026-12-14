<script module lang="ts">
  // The corners (theme.css `--radius-*`: `rounded-sm`, `rounded-lg`, …), each on a box as round as
  // it, with what it rounds; and the nested corner: a box inside another is its radius less the
  // inset (`nested-*`, `rounded-nested`).
  import { defineMeta } from '@storybook/svelte-vite';
  import { named, THEME } from './tokens';

  const { Story } = defineMeta({ title: 'Foundations/Radii' });

  const RADII = named(THEME, '--radius-').filter((t) => t.name !== '--radius-nested');
</script>

<Story name="Radii" asChild>
  <div class="flex flex-wrap gap-6">
    {#each RADII as radius (radius.name)}
      <figure class="grid justify-items-center gap-2">
        <span
          class="size-24 border border-edge surface-card"
          style:border-radius="var({radius.name})"
          aria-hidden="true"
        ></span>
        <figcaption class="grid justify-items-center text-center">
          <span class="text-label mono">rounded-{radius.name.slice('--radius-'.length)}</span>
          <span class="text-caption text-muted mono">{radius.value}</span>
          {#if radius.note}<span class="max-w-40 text-caption text-faint">{radius.note}</span>{/if}
        </figcaption>
      </figure>
    {/each}
  </div>
</Story>

<!-- A sheet's corner (14) holds a plate 6 in from it: the plate's corner is 14 less 6. -->
<Story name="Nested corners" asChild>
  <div class="flex gap-6">
    <div class="relative size-48 rounded-lg surface-sheet [--corner:var(--radius-lg)]">
      <span
        class="absolute top-1.5 left-1.5 h-10 w-28 border border-edge surface-card nested-1.5 rounded-nested"
      ></span>
    </div>
    <div class="relative size-48 rounded-lg surface-sheet [--corner:var(--radius-lg)]">
      <span class="absolute top-3 left-3 h-10 w-28 border border-edge surface-card nested-3 rounded-nested"
      ></span>
    </div>
  </div>
</Story>
