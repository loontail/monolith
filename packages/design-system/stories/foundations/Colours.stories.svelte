<script module lang="ts">
  // Every colour of the palette (tokens.css), Dusk and Fog side by side, by what it is for. A
  // component names one of these; it writes no colour of its own (eslint `monolith/ui-colours`).
  import { defineMeta } from '@storybook/svelte-vite';
  import Swatches from './Swatches.svelte';
  import { DUSK, FOG, named } from './tokens';

  const { Story } = defineMeta({
    title: 'Foundations/Colours',
    parameters: { frame: 'bare' },
  });

  /** Fog's colours that Dusk has too, in Dusk's order, then Fog's own. */
  const both = [...DUSK, ...FOG.filter((t) => !DUSK.some((d) => d.name === t.name))];
</script>

<Story name="Both themes" asChild>
  <div class="grid grid-cols-2 gap-4 p-4">
    <Swatches theme="dark" tokens={both} />
    <Swatches theme="light" tokens={both} />
  </div>
</Story>

<!-- The states and what they tell: ok, attention, error, info, and the changes of files and diffs. -->
<Story name="States and changes" asChild>
  <div class="grid grid-cols-2 gap-4 p-4">
    {#each ['dark', 'light'] as const as theme (theme)}
      <Swatches
        {theme}
        tokens={[
          ...named(both, '--ok'),
          ...named(both, '--attention'),
          ...named(both, '--error'),
          ...named(both, '--info'),
          ...named(both, '--diff'),
          ...named(both, '--change'),
        ]}
      />
    {/each}
  </div>
</Story>
