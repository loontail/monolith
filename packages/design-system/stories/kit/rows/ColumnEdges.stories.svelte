<script module lang="ts">
  // ColumnEdges: the edges between the columns of a table, over its whole height, laid over its rows:
  // every click but their own 3 px goes to the rows. Dragged, or moved with the arrows; a double click
  // forgets the drag. Their line shows only under the pointer, while dragged and with the keys on it.
  // Alone, taking the keys (a table without a head row), or the pointer's only under a head row that
  // has the same edges for the keys (`keys={false}`); under the pointer and with the keys on one.
  import { defineMeta } from '@storybook/svelte-vite';
  import ColumnEdges from '../../../src/ColumnEdges.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import { columnsOf } from './columns';
  import Table from './Table.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/ColumnEdges',
    component: ColumnEdges,
    argTypes: { columns: { control: false }, heads: { control: 'object' }, keys: { control: 'boolean' } },
  });
</script>

<!-- No head row: the edges over the rows take the keys. Drag one, or Tab to it. -->
<Story name="Alone" asChild>
  <Table columns={columnsOf('alone')} width={720} head={false} edges="keys" />
</Story>

<!-- Under a ruled head row whose edges take the keys: these are the pointer's only. -->
<Story name="Under a head" asChild>
  <Table columns={columnsOf('under')} width={720} ruled edges="pointer" />
</Story>

<!-- An edge under the pointer, and with the keys on it. -->
<Story name="Edge states" asChild>
  <Rows>
    {#each ['hover', 'focus-visible'] as force (force)}
      <Row name={force}>
        <div data-force={force} data-force-on="[data-column-edges] [data-column-resize='graph']">
          <Table columns={columnsOf(force)} width={640} head={false} edges="keys" />
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Too narrow for every column: one that left has no edge. -->
<Story name="Narrow" asChild>
  <Table columns={columnsOf('narrow')} width={440} ruled edges="pointer" />
</Story>
