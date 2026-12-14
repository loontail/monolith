<script module lang="ts">
  // What runs, where a strip of Git has its icon (Working): the kit's spinner at the size of the
  // icon it stands for.
  import { defineMeta } from '@storybook/svelte-vite';
  import Working from '$lib/components/git/Working.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/Working',
    component: Working,
    args: { size: 17 },
    argTypes: { size: { control: { type: 'range', min: 10, max: 24 } } },
  });
</script>

<Story name="Playground" />

<Story name="Sizes" asChild>
  <Rows>
    <Row name="a strip's (17)"><Working /></Row>
    <Row name="a row's (14)"><Working size={14} /></Row>
    <Row name="beside words">
      <span class="flex items-center gap-2 text-base"><Working />Fetching from origin…</span>
    </Row>
  </Rows>
</Story>
