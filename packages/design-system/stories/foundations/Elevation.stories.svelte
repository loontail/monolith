<script module lang="ts">
  // Elevation and glass: the window is a frame (`surface-window`, the app's drawing under glass)
  // with islands on it (`surface-sheet`); in an island, cards, a detail and the well; controls are
  // veils over whatever they stand on (`glass-plate`, `glass-ink`, `glass-well`, `glass-field`);
  // what floats is frost (`frost-pop` with `shadow-pop`, a tooltip's `shadow-tip`); under every
  // modal one scrim (`scrim-glass`). Each drawn by its utility, so it is the app's.
  import { defineMeta } from '@storybook/svelte-vite';
  import { named, THEME } from './tokens';

  const { Story } = defineMeta({ title: 'Foundations/Elevation & glass', parameters: { frame: 'bare' } });

  const SHADOWS = named(THEME, '--shadow-');
</script>

<!-- The window's grounds, from the frame in. -->
<Story name="Surfaces" asChild>
  <div class="flex min-h-screen gap-2 surface-window p-2">
    <aside class="grid w-48 content-start gap-1 p-3 text-label">
      <span class="text-muted">surface-window</span>
      <span>The frame: the title row, the side bar</span>
    </aside>
    <div class="grid flex-1 content-start gap-4 surface-sheet p-6" data-island>
      <span class="text-label text-muted">surface-sheet: an island</span>
      <div class="grid grid-cols-3 gap-4">
        <div class="grid gap-1 rounded-md border border-line surface-card p-card text-label">
          <span class="text-muted">surface-card</span><span>A card in an island</span>
        </div>
        <div class="grid gap-1 rounded-md surface-detail p-card text-label">
          <span class="text-muted">surface-detail</span><span>The unfolded part of a row</span>
        </div>
        <div class="grid gap-1 rounded-md surface-side p-card text-label">
          <span class="text-muted">surface-side</span><span>The well: a terminal, a console</span>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <span class="flex h-control items-center rounded-md px-3 text-label glass-plate">glass-plate</span>
        <span
          class="flex h-control items-center rounded-md bg-primary px-3 text-label text-on-primary glass-ink"
        >
          glass-ink
        </span>
        <span class="flex h-control items-center rounded-md px-3 text-label glass-well">glass-well</span>
        <span
          class="flex h-control w-48 items-center rounded-md border border-edge px-3 text-label glass-field"
        >
          glass-field
        </span>
        <span class="flex h-control items-center rounded-full px-3 text-label glass-chip">glass-chip</span>
      </div>
    </div>
  </div>
</Story>

<!-- What floats: frost over what is under it, with its shadow. -->
<Story name="Frost and shadows" asChild>
  <div class="flex min-h-screen gap-2 surface-window p-2">
    <div class="relative grid flex-1 content-start gap-3 surface-sheet p-6" data-island>
      {#each Array.from({ length: 8 }, (_, i) => i) as i (i)}
        <p class="text-base text-muted">
          A line of the page under the frost, so the blur shows: line {i + 1} of what scrolls under a menu.
        </p>
      {/each}
      <div class="absolute top-10 left-16 grid w-64 gap-1 rounded-pop p-pop shadow-pop frost frost-pop">
        <span class="text-label font-medium">frost frost-pop · shadow-pop</span>
        <span class="text-label text-muted">A menu's and a popover's plate</span>
      </div>
      <div class="absolute top-44 left-96 grid w-64 gap-1 rounded-pop p-pop shadow-pop frost">
        <span class="text-label font-medium">frost</span>
        <span class="text-label text-muted">A dialog's, a tooltip's</span>
      </div>
      <div class="absolute top-72 left-24 grid gap-4">
        {#each SHADOWS as shadow (shadow.name)}
          <span
            class="flex h-12 w-64 items-center rounded-md surface-card px-3 text-label mono"
            style:box-shadow="var({shadow.name})"
          >
            shadow-{shadow.name.slice('--shadow-'.length)}
          </span>
        {/each}
      </div>
    </div>
  </div>
</Story>

<!-- Under every modal: one scrim that dims and never blurs. -->
<Story name="Scrim" asChild>
  <div class="relative flex min-h-screen gap-2 surface-window p-2">
    <div class="grid flex-1 content-start gap-3 surface-sheet p-6" data-island>
      <p class="text-base">What a dialog stands over.</p>
    </div>
    <div class="absolute inset-0 grid place-items-center scrim-glass">
      <div class="grid w-80 gap-2 rounded-float p-dialog shadow-window frost">
        <span class="text-heading">A dialog</span>
        <span class="text-label text-muted">scrim-glass under it, frost and shadow-window on it.</span>
      </div>
    </div>
  </div>
</Story>
