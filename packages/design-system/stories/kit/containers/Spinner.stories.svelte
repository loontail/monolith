<script module lang="ts">
  // Spinner: something runs. Its four sizes (9 in a badge and a plate's chevron, 12 in a row, 16 in
  // a panel, 22 large), its colours on another ground (`--spinner-track`, `--spinner-head`), and
  // where it stands: in a row before words, in a button that runs, in a plate.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import { Plus } from '../../../src/icons';
  import Plate from '../../../src/Plate.svelte';
  import Spinner from '../../../src/Spinner.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const SIZES = [9, 12, 16, 22] as const;

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/Spinner',
    component: Spinner,
    args: { size: 16 },
    argTypes: { size: { control: 'select', options: SIZES } },
  });
</script>

<Story name="Playground" />

<Story name="Sizes" asChild>
  <Rows>
    {#each SIZES as size (size)}
      <Row name="{size} px"><Spinner {size} /></Row>
    {/each}
  </Rows>
</Story>

<!-- Every spinner on the page turns as one, whenever it was drawn. On a ground of another colour its
     track and its head take that ground's (here the primary button's). -->
<Story name="In place" asChild>
  <Rows>
    <Row name="row">
      <span class="flex items-center gap-icon text-muted"><Spinner /> Reading the folder</span>
    </Row>
    <Row name="button">
      <Button icon={Plus} busy>Adding</Button>
      <Button variant="primary" busy>Committing</Button>
    </Row>
    <Row name="plate">
      <Plate chevron busy>Opus 5.5</Plate>
    </Row>
    <Row name="own colours">
      <span
        class="grid size-10 place-items-center rounded-md bg-primary [--spinner-head:var(--on-primary)] [--spinner-track:var(--on-primary-track)]"
      >
        <Spinner size={16} />
      </span>
      <span
        class="grid size-10 place-items-center rounded-md bg-error-soft [--spinner-head:var(--error-text)]"
      >
        <Spinner size={16} />
      </span>
    </Row>
  </Rows>
</Story>
