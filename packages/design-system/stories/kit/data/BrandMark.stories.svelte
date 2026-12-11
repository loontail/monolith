<script module lang="ts">
  // BrandMark: the Monolith glyph from the app icon without its tile, in the current colour.
  // Decoration: the name stands beside it.
  import { defineMeta } from '@storybook/svelte-vite';
  import BrandMark from '../../../src/BrandMark.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/BrandMark',
    component: BrandMark,
    args: { size: 19 },
    argTypes: { size: { control: { type: 'range', min: 12, max: 96, step: 1 } } },
  });
</script>

<Story name="Playground" />

<!-- Its sizes, in the colour of the words round it. -->
<Story name="Sizes and colours" asChild>
  <Rows>
    <Row name="sizes">
      {#each [14, 19, 24, 32, 46, 64] as size (size)}<BrandMark {size} />{/each}
    </Row>
    <Row name="colours">
      <span class="text-fg"><BrandMark size={32} /></span>
      <span class="text-muted"><BrandMark size={32} /></span>
      <span class="text-primary"><BrandMark size={32} /></span>
    </Row>
    <Row name="with its name">
      <span class="flex items-center gap-2 text-title"><BrandMark />Monolith</span>
    </Row>
  </Rows>
</Story>
